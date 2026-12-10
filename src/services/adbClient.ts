import { Adb, AdbDaemonTransport, type AdbSync } from '@yume-chan/adb';
import AdbWebCredentialStore from '@yume-chan/adb-credential-web';
import { AdbDaemonWebUsbDeviceManager } from '@yume-chan/adb-daemon-webusb';
import JSZip from 'jszip';

export type AdbTransportMode = 'webusb' | 'ws-bridge';

export interface AdbDeviceDescriptor {
  serial: string;
  state: string;
  detail: string;
}

export interface StreamHandle {
  stop: () => Promise<void>;
}

export interface AdbSessionAdapter {
  mode: AdbTransportMode;
  serial: string;
  label: string;
  shell: (cmd: string) => Promise<string>;
  spawnStream: (
    args: string[],
    onData: (chunk: string) => void,
    onErr?: (chunk: string) => void
  ) => Promise<StreamHandle>;
  pullText: (remotePath: string) => Promise<{ found: boolean; text: string }>;
  installApk: (file?: File, useLocalProbe?: boolean) => Promise<string>;
  disconnect: () => Promise<void>;
}

const SNAPSHOT_COMMANDS: Array<{ name: string; cmd: string }> = [
  {
    name: 'device-properties',
    cmd: 'for p in ro.product.model ro.product.brand ro.build.version.release ro.build.version.sdk ro.build.display.id ro.build.version.incremental ro.build.fingerprint; do echo "$p=$(getprop $p)"; done',
  },
  { name: 'input-dumpsys', cmd: 'dumpsys input' },
  { name: 'input-devices', cmd: 'cat /proc/bus/input/devices' },
  { name: 'input-permissions', cmd: 'ls -ld /dev/input 2>&1; ls -l /dev/input 2>&1' },
  { name: 'shell-identity', cmd: 'id' },
  { name: 'input-getevent-capabilities', cmd: 'getevent -lp' },
  {
    name: 'input-keylayout-hits',
    cmd: 'grep -R -n -E "key 102|key 172" /system/usr/keylayout /vendor/usr/keylayout 2>/dev/null',
  },
  {
    name: 'home-resolver',
    cmd: 'cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.HOME',
  },
  { name: 'window-dumpsys', cmd: 'dumpsys window windows' },
  { name: 'window-policy', cmd: 'dumpsys window policy' },
  { name: 'activity-dumpsys', cmd: 'dumpsys activity activities' },
  { name: 'power-dumpsys', cmd: 'dumpsys power' },
  { name: 'display-dumpsys', cmd: 'dumpsys display' },
  { name: 'hdmi-control', cmd: 'dumpsys hdmi_control' },
  { name: 'memory-proc', cmd: 'cat /proc/meminfo' },
  { name: 'memory-dumpsys', cmd: 'dumpsys meminfo' },
  { name: 'activity-processes', cmd: 'dumpsys activity processes' },
  { name: 'top-snapshot', cmd: 'top -n 1 -m 40' },
];

export const PROBE_PACKAGE = 'com.projectivybridge.labprobe';

export function isWebUsbSupported(): boolean {
  return typeof navigator !== 'undefined' && 'usb' in navigator && !!AdbDaemonWebUsbDeviceManager.BROWSER;
}

export async function connectWebUsbSession(onLog?: (msg: string) => void): Promise<AdbSessionAdapter> {
  const manager = AdbDaemonWebUsbDeviceManager.BROWSER;
  if (!manager) {
    throw new Error('WebUSB não disponível neste navegador. Use Chrome ou Edge em HTTPS/localhost.');
  }
  const device = await manager.requestDevice();
  if (!device) {
    throw new Error('Nenhum dispositivo USB foi selecionado.');
  }

  onLog?.(`Conectando USB a ${device.name || device.serial}...`);
  let connection;
  try {
    connection = await device.connect();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/claim|busy|interface/i.test(msg)) {
      throw new Error(
        'Interface USB ocupada pelo ADB do Windows. Feche o adb.exe ("adb kill-server") ou use a Ponte Wi-Fi.'
      );
    }
    throw err;
  }

  onLog?.('Autenticando chave ADB (confirme no Fire TV se solicitado)...');
  const credentialStore = new AdbWebCredentialStore('ProjectivyBridgeLab');
  const transport = await AdbDaemonTransport.authenticate({
    serial: device.serial,
    connection,
    credentialStore,
  });
  const adb = new Adb(transport);

  return {
    mode: 'webusb',
    serial: device.serial,
    label: `${device.name || 'Dispositivo USB'} (${device.serial})`,
    shell: async (cmd: string) => {
      return await adb.subprocess.noneProtocol.spawnWaitText(cmd);
    },
    spawnStream: async (args: string[], onData: (chunk: string) => void) => {
      const cmd = args[0] === 'shell' ? args.slice(1).join(' ') : args.join(' ');
      const proc = await adb.subprocess.noneProtocol.spawn(cmd);
      const reader = proc.output.getReader();
      const decoder = new TextDecoder('utf-8', { fatal: false });
      let stopped = false;

      void (async () => {
        try {
          while (!stopped) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value) onData(decoder.decode(value, { stream: true }));
          }
          const tail = decoder.decode();
          if (tail) onData(tail);
        } catch {
          // Stream closed
        }
      })();

      return {
        stop: async () => {
          stopped = true;
          try {
            await proc.kill();
          } catch {
            // Ignore
          }
          try {
            await reader.cancel();
          } catch {
            // Ignore
          }
        },
      };
    },
    pullText: async (remotePath: string) => {
      const sync = await adb.sync();
      try {
        const readable = sync.read(remotePath);
        const reader = readable.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            total += value.byteLength;
          }
        }
        const merged = new Uint8Array(total);
        let offset = 0;
        for (const c of chunks) {
          merged.set(c, offset);
          offset += c.byteLength;
        }
        return { found: true, text: new TextDecoder('utf-8').decode(merged) };
      } catch {
        return { found: false, text: '' };
      } finally {
        await sync.dispose();
      }
    },
    installApk: async (file?: File) => {
      if (!file) throw new Error('Selecione o arquivo BridgeLabProbe.apk para enviar por WebUSB.');
      const remoteApk = '/data/local/tmp/BridgeLabProbe.apk';
      const bytes = new Uint8Array(await file.arrayBuffer());
      const sync = await adb.sync();
      try {
        const stream = new globalThis.ReadableStream<Uint8Array>({
          start(controller) {
            const chunkSize = 64 * 1024;
            for (let i = 0; i < bytes.length; i += chunkSize) {
              controller.enqueue(bytes.subarray(i, i + chunkSize));
            }
            controller.close();
          },
        });
        await sync.write({
          filename: remoteApk,
          file: stream as unknown as Parameters<AdbSync['write']>[0]['file'],
        });
      } finally {
        await sync.dispose();
      }
      const res = await adb.subprocess.noneProtocol.spawnWaitText(`pm install -r ${remoteApk}`);
      await adb.subprocess.noneProtocol.spawnWaitText(`rm -f ${remoteApk}`).catch(() => '');
      return res.trim();
    },
    disconnect: async () => {
      await adb.close();
    },
  };
}

export class WifiBridgeClient {
  private ws: WebSocket | null = null;
  private reqCounter = 0;
  private pending = new Map<
    number,
    { resolve: (data: Record<string, unknown>) => void; reject: (err: Error) => void }
  >();
  private streamListeners = new Map<string, { onData: (c: string) => void; onErr?: (c: string) => void }>();

  async connect(url = 'ws://127.0.0.1:8765'): Promise<{ adbPath: string | null; localProbeExists: boolean }> {
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(url);
      const timer = window.setTimeout(() => {
        ws.close();
        reject(new Error('Tempo esgotado ao conectar na Ponte Wi-Fi (ws://127.0.0.1:8765).'));
      }, 4000);

      ws.onopen = () => {
        window.clearTimeout(timer);
        this.ws = ws;
        resolve();
      };
      ws.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('Ponte Wi-Fi local não detectada em ws://127.0.0.1:8765.'));
      };
      ws.onclose = () => {
        for (const p of this.pending.values()) p.reject(new Error('Conexão com a Ponte Wi-Fi encerrada.'));
        this.pending.clear();
        this.ws = null;
      };
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(String(evt.data)) as Record<string, unknown>;
          if (typeof msg.id === 'number' && this.pending.has(msg.id)) {
            const entry = this.pending.get(msg.id)!;
            this.pending.delete(msg.id);
            if (msg.ok === false) {
              entry.reject(new Error(String(msg.error || msg.output || 'Erro na Ponte Wi-Fi.')));
            } else {
              entry.resolve(msg);
            }
            return;
          }
          if (msg.type === 'stream_data' && typeof msg.streamId === 'string') {
            this.streamListeners.get(msg.streamId)?.onData(String(msg.chunk || ''));
          } else if (msg.type === 'stream_err' && typeof msg.streamId === 'string') {
            this.streamListeners.get(msg.streamId)?.onErr?.(String(msg.chunk || ''));
          }
        } catch {
          // Ignore malformed frame
        }
      };
    });

    const ping = await this.rpc('ping', {});
    return {
      adbPath: typeof ping.adbPath === 'string' ? ping.adbPath : null,
      localProbeExists: Boolean(ping.localProbeExists),
    };
  }

  get connected(): boolean {
    return !!this.ws && this.ws.readyState === WebSocket.OPEN;
  }

  async rpc(type: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('Ponte Wi-Fi não conectada.');
    }
    const id = ++this.reqCounter;
    return await new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws!.send(JSON.stringify({ id, type, ...payload }));
    });
  }

  async listDevices(): Promise<{ devices: AdbDeviceDescriptor[]; adbPath: string | null }> {
    const r = await this.rpc('list_devices', {});
    return {
      devices: Array.isArray(r.devices) ? (r.devices as AdbDeviceDescriptor[]) : [],
      adbPath: typeof r.adbPath === 'string' ? r.adbPath : null,
    };
  }

  async connectWifi(address: string): Promise<string> {
    const r = await this.rpc('connect_wifi', { address });
    return String(r.output || '');
  }

  async downloadAdb(): Promise<string> {
    const r = await this.rpc('download_adb', {});
    return String(r.adbPath || '');
  }

  createSessionAdapter(serial: string): AdbSessionAdapter {
    return {
      mode: 'ws-bridge',
      serial,
      label: `${serial} (Ponte Wi-Fi)`,
      shell: async (cmd: string) => {
        const r = await this.rpc('shell', { serial, cmd });
        return String(r.output || '');
      },
      spawnStream: async (args: string[], onData: (chunk: string) => void, onErr?: (chunk: string) => void) => {
        const streamId = `s_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        this.streamListeners.set(streamId, { onData, onErr });
        await this.rpc('stream_start', { streamId, serial, args });
        return {
          stop: async () => {
            try {
              await this.rpc('stream_stop', { streamId });
            } finally {
              this.streamListeners.delete(streamId);
            }
          },
        };
      },
      pullText: async (remotePath: string) => {
        const r = await this.rpc('pull_text', { serial, remotePath });
        return { found: Boolean(r.found), text: String(r.text || '') };
      },
      installApk: async (file?: File, useLocalProbe?: boolean) => {
        if (useLocalProbe) {
          const r = await this.rpc('install_apk', { serial, useLocalProbe: true });
          return String(r.output || '');
        }
        if (!file) throw new Error('Selecione o arquivo BridgeLabProbe.apk.');
        const buf = new Uint8Array(await file.arrayBuffer());
        let binary = '';
        const chunk = 0x8000;
        for (let i = 0; i < buf.length; i += chunk) {
          binary += String.fromCharCode(...buf.subarray(i, i + chunk));
        }
        const r = await this.rpc('install_apk', {
          serial,
          useLocalProbe: false,
          filename: file.name,
          base64: btoa(binary),
        });
        return String(r.output || '');
      },
      disconnect: async () => {
        // Keep bridge socket alive unless explicitly closed
      },
    };
  }

  close(): void {
    try {
      this.ws?.close();
    } catch {
      // Ignore
    }
    this.ws = null;
  }
}

export async function collectSnapshotFiles(
  adapter: AdbSessionAdapter,
  suffix: string,
  onProgress?: (name: string) => void
): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const entry of SNAPSHOT_COMMANDS) {
    const filename = `${entry.name}-${suffix}.txt`;
    try {
      const out = await adapter.shell(entry.cmd);
      files[filename] = out;
      onProgress?.(`Coletado: ${filename}`);
    } catch (err) {
      files[filename] = `COLETA FALHOU: ${err instanceof Error ? err.message : String(err)}`;
      onProgress?.(`Aviso em ${filename}`);
    }
  }
  return files;
}

export async function checkProbeInstalled(adapter: AdbSessionAdapter): Promise<boolean> {
  try {
    const res = await adapter.shell(`pm path ${PROBE_PACKAGE}`);
    return res.includes('package:');
  } catch {
    return false;
  }
}

export async function buildZipBlob(files: Record<string, string>): Promise<Blob> {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(files)) {
    zip.file(name, content);
  }
  return await zip.generateAsync({ type: 'blob' });
}

export function formatTimestampId(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(
    d.getMinutes()
  )}${pad(d.getSeconds())}`;
}
