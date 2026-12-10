import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  BookmarkPlus,
  CheckCircle2,
  Download,
  FolderArchive,
  Play,
  RefreshCw,
  Smartphone,
  Square,
  Usb,
  Wifi,
} from 'lucide-react';
import {
  PROBE_PACKAGE,
  WifiBridgeClient,
  buildZipBlob,
  checkProbeInstalled,
  collectSnapshotFiles,
  connectWebUsbSession,
  formatTimestampId,
  isWebUsbSupported,
  type AdbDeviceDescriptor,
  type AdbSessionAdapter,
  type StreamHandle,
} from '../services/adbClient.ts';
import type { SessionAnalysisResult } from '../types.ts';

interface LiveCaptureTabProps {
  onSessionAnalyzed: (result: SessionAnalysisResult) => void;
}

interface ActiveCaptureState {
  sessionId: string;
  scenario: string;
  startedAtMs: number;
  files: Record<string, string>;
  geteventBuf: string[];
  logcatBuf: string[];
  focusBuf: string[];
  clockSyncs: string[];
  eventMarkers: string[];
  streams: StreamHandle[];
  probeStarted: boolean;
}

const SCENARIOS = [
  'Livre (sem cenário fixo)',
  '1 · HOME 1x (em outro app)',
  '2 · HOME 2x rápido',
  '3 · HOME já no Projectivy',
  '4 · HOME pós-repouso',
  '5 · HOME ao abrir/fechar app',
];

const DURATION_OPTIONS = [
  { label: 'Sem limite (manual)', seconds: 0 },
  { label: '2 min (120s)', seconds: 120 },
  { label: '5 min (300s)', seconds: 300 },
  { label: '10 min (600s)', seconds: 600 },
];

export const LiveCaptureTab: React.FC<LiveCaptureTabProps> = ({ onSessionAnalyzed }) => {
  const [transportTab, setTransportTab] = useState<'wifi' | 'webusb'>('wifi');
  const [adapter, setAdapter] = useState<AdbSessionAdapter | null>(null);
  const [probeInstalled, setProbeInstalled] = useState<boolean | null>(null);

  // Wi-Fi Bridge state
  const bridgeRef = useRef<WifiBridgeClient | null>(null);
  const [bridgeConnected, setBridgeConnected] = useState(false);
  const [bridgeAdbPath, setBridgeAdbPath] = useState<string | null>(null);
  const [localProbeExists, setLocalProbeExists] = useState(false);
  const [wifiDevices, setWifiDevices] = useState<AdbDeviceDescriptor[]>([]);
  const [selectedSerial, setSelectedSerial] = useState('');
  const [wifiAddress, setWifiAddress] = useState('192.168.1.50:5555');

  // Capture & UI state
  const [scenario, setScenario] = useState(SCENARIOS[0]);
  const [maxSeconds, setMaxSeconds] = useState<number>(0);
  const [capturing, setCapturing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [markerText, setMarkerText] = useState('HOME pressionado');
  const [liveStats, setLiveStats] = useState({ getLines: 0, homeHits: 0, logLines: 0, focusSamples: 0, markers: 0 });
  const [logs, setLogs] = useState<Array<{ ts: string; level: 'INFO' | 'SUCCESS' | 'WARN' | 'ERROR'; msg: string }>>([
    {
      ts: new Date().toTimeString().slice(0, 8),
      level: 'INFO',
      msg: 'Pronto. Conecte por Wi-Fi (Ponte Local) ou cabo USB (WebUSB) sem limite forçado de tempo.',
    },
  ]);
  const [lastZip, setLastZip] = useState<{ name: string; url: string } | null>(null);

  const captureRef = useRef<ActiveCaptureState | null>(null);
  const apkInputRef = useRef<HTMLInputElement | null>(null);

  const addLog = (msg: string, level: 'INFO' | 'SUCCESS' | 'WARN' | 'ERROR' = 'INFO') => {
    const ts = new Date().toTimeString().slice(0, 8);
    setLogs((prev) => [...prev.slice(-80), { ts, level, msg }]);
  };

  useEffect(() => {
    if (!capturing) return;
    const id = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [capturing]);

  useEffect(() => {
    if (capturing && maxSeconds > 0 && elapsedSec >= maxSeconds && !busy) {
      addLog(`Tempo limite (${maxSeconds}s) atingido. Finalizando sessão...`, 'WARN');
      void handleFinishCapture();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [elapsedSec, maxSeconds, capturing]);

  useEffect(() => {
    return () => {
      if (lastZip) URL.revokeObjectURL(lastZip.url);
    };
  }, [lastZip]);

  const syncProbeBadge = async (session: AdbSessionAdapter | null) => {
    if (!session) {
      setProbeInstalled(null);
      return;
    }
    const ok = await checkProbeInstalled(session);
    setProbeInstalled(ok);
  };

  const handleConnectWebUsb = async () => {
    setBusy(true);
    try {
      if (adapter) await adapter.disconnect();
      const session = await connectWebUsbSession((m) => addLog(m, 'INFO'));
      setAdapter(session);
      addLog(`USB conectado: ${session.label}`, 'SUCCESS');
      await syncProbeBadge(session);
    } catch (err) {
      addLog(err instanceof Error ? err.message : String(err), 'ERROR');
    } finally {
      setBusy(false);
    }
  };

  const refreshWifiDevices = async (client: WifiBridgeClient) => {
    const res = await client.listDevices();
    setWifiDevices(res.devices);
    if (res.adbPath) setBridgeAdbPath(res.adbPath);
    const ready = res.devices.find((d) => d.state === 'device') ?? res.devices[0];
    if (ready) {
      setSelectedSerial(ready.serial);
      if (ready.state === 'device') {
        const session = client.createSessionAdapter(ready.serial);
        setAdapter(session);
        await syncProbeBadge(session);
      } else {
        setAdapter(null);
        setProbeInstalled(null);
      }
    } else {
      setSelectedSerial('');
      setAdapter(null);
      setProbeInstalled(null);
    }
    return res.devices;
  };

  const handleConnectBridge = async () => {
    setBusy(true);
    try {
      const client = bridgeRef.current ?? new WifiBridgeClient();
      bridgeRef.current = client;
      const info = await client.connect();
      setBridgeConnected(true);
      setBridgeAdbPath(info.adbPath);
      setLocalProbeExists(info.localProbeExists);
      addLog('Ponte Wi-Fi conectada em ws://127.0.0.1:8765.', 'SUCCESS');
      if (info.adbPath) {
        const devs = await refreshWifiDevices(client);
        addLog(`Dispositivos ADB: ${devs.filter((d) => d.state === 'device').length} pronto(s).`);
      } else {
        addLog('ADB ainda não localizado na máquina. Use "Baixar ADB".', 'WARN');
      }
    } catch (err) {
      setBridgeConnected(false);
      addLog(err instanceof Error ? err.message : String(err), 'ERROR');
    } finally {
      setBusy(false);
    }
  };

  const handleWifiDeviceConnect = async () => {
    if (!bridgeRef.current?.connected) {
      addLog('Conecte primeiro à Ponte Wi-Fi local.', 'WARN');
      return;
    }
    const addr = wifiAddress.trim();
    if (!/^[\w.-]+:\d{1,5}$/.test(addr)) {
      addLog('Informe IP e porta válidos (ex.: 192.168.1.50:5555).', 'WARN');
      return;
    }
    setBusy(true);
    try {
      const out = await bridgeRef.current.connectWifi(addr);
      addLog(out || `Conectado a ${addr}`);
      await refreshWifiDevices(bridgeRef.current);
    } catch (err) {
      addLog(err instanceof Error ? err.message : String(err), 'ERROR');
    } finally {
      setBusy(false);
    }
  };

  const handleBridgeDownloadAdb = async () => {
    if (!bridgeRef.current?.connected) return;
    setBusy(true);
    try {
      addLog('Baixando Platform-Tools oficiais do Android...');
      const path = await bridgeRef.current.downloadAdb();
      setBridgeAdbPath(path);
      addLog(`ADB instalado: ${path}`, 'SUCCESS');
      await refreshWifiDevices(bridgeRef.current);
    } catch (err) {
      addLog(err instanceof Error ? err.message : String(err), 'ERROR');
    } finally {
      setBusy(false);
    }
  };

  const handleSelectWifiSerial = async (serial: string) => {
    setSelectedSerial(serial);
    if (!bridgeRef.current?.connected || !serial) return;
    const dev = wifiDevices.find((d) => d.serial === serial);
    if (dev?.state === 'device') {
      const session = bridgeRef.current.createSessionAdapter(serial);
      setAdapter(session);
      await syncProbeBadge(session);
    } else {
      setAdapter(null);
      setProbeInstalled(null);
    }
  };

  const recordTimeSync = async (session: AdbSessionAdapter, label: string): Promise<string> => {
    const before = Date.now();
    const uptime = (await session.shell('cat /proc/uptime')).trim();
    const after = Date.now();
    return JSON.stringify({
      marker: label,
      host_utc_before_ms: before,
      device_proc_uptime: uptime,
      host_utc_after_ms: after,
      host_midpoint_utc_ms: Math.round((before + after) / 2),
    });
  };

  const handleStartCapture = async () => {
    if (!adapter || capturing || busy) return;
    setBusy(true);
    try {
      const sessionId = formatTimestampId();
      const state: ActiveCaptureState = {
        sessionId,
        scenario,
        startedAtMs: Date.now(),
        files: {},
        geteventBuf: [],
        logcatBuf: [],
        focusBuf: [],
        clockSyncs: [],
        eventMarkers: [],
        streams: [],
        probeStarted: false,
      };
      captureRef.current = state;

      state.files['session-info.txt'] = [
        'ProjectivyBridge Lab 0.2.8 WEB-PWA',
        `Início: ${new Date().toISOString()}`,
        `Cenário: ${scenario}`,
        `Transporte: ${adapter.mode === 'webusb' ? 'WebUSB direto' : 'ADB Wi-Fi (Ponte Local)'}`,
        'Modo: coleta passiva; nenhum comando HOME sintético enviado.',
      ].join('\n');

      addLog(`Coletando snapshot inicial (${scenario})...`);
      try {
        state.clockSyncs.push(await recordTimeSync(adapter, 'session_start'));
      } catch (e) {
        addLog(`Aviso no clock-sync inicial: ${e instanceof Error ? e.message : String(e)}`, 'WARN');
      }

      const preFiles = await collectSnapshotFiles(adapter, 'pre');
      Object.assign(state.files, preFiles);

      // Start Sonda APK if installed
      if (await checkProbeInstalled(adapter)) {
        try {
          const sdkText = await adapter.shell('getprop ro.build.version.sdk');
          const sdk = Number.parseInt(sdkText.trim(), 10) || 28;
          const verb = sdk >= 26 ? 'start-foreground-service' : 'startservice';
          const probeOut = await adapter.shell(
            `am ${verb} -n ${PROBE_PACKAGE}/.ProbeService -a ${PROBE_PACKAGE}.START --es session_id ${sessionId}`
          );
          state.files['probe-start.txt'] = probeOut;
          state.probeStarted = !/error:|permission denial|exception/i.test(probeOut);
          addLog(
            state.probeStarted
              ? 'Sonda interna acionada no Fire TV.'
              : `Aviso ao acionar Sonda: ${probeOut.trim()}`,
            state.probeStarted ? 'SUCCESS' : 'WARN'
          );
        } catch (err) {
          addLog(`Falha ao iniciar Sonda: ${err instanceof Error ? err.message : String(err)}`, 'WARN');
        }
      } else {
        addLog('Sonda APK não instalada; sessão seguirá somente com ADB.', 'WARN');
      }

      setLiveStats({ getLines: 0, homeHits: 0, logLines: 0, focusSamples: 0, markers: 0 });

      const logStream = await adapter.spawnStream(['logcat', '-v', 'monotonic', '-b', 'all', '-T', '1'], (chunk) => {
        state.logcatBuf.push(chunk);
        const lines = chunk.split(/\r?\n/).filter(Boolean).length;
        setLiveStats((s) => ({ ...s, logLines: s.logLines + lines }));
      });
      const getStream = await adapter.spawnStream(['shell', 'getevent', '-lt'], (chunk) => {
        state.geteventBuf.push(chunk);
        const split = chunk.split(/\r?\n/).filter(Boolean);
        const homeCount = split.filter((l) => /KEY_HOME|KEY_HOMEPAGE|0066|00ac/i.test(l)).length;
        setLiveStats((s) => ({ ...s, getLines: s.getLines + split.length, homeHits: s.homeHits + homeCount }));
      });
      const focusCmd =
        'while true; do echo "UPTIME=$(cat /proc/uptime)"; dumpsys window windows | grep -E "mCurrentFocus|mFocusedApp"; sleep 0.5; done';
      const focusStream = await adapter.spawnStream(['shell', 'sh', '-c', focusCmd], (chunk) => {
        state.focusBuf.push(chunk);
        const samples = (chunk.match(/UPTIME=/g) || []).length;
        if (samples > 0) setLiveStats((s) => ({ ...s, focusSamples: s.focusSamples + samples }));
      });

      state.streams.push(logStream, getStream, focusStream);
      setElapsedSec(0);
      setCapturing(true);
      addLog('Captura em andamento! Pressione HOME no controle e clique em Finalizar quando terminar.', 'SUCCESS');
    } catch (err) {
      addLog(err instanceof Error ? err.message : String(err), 'ERROR');
      if (captureRef.current) {
        for (const st of captureRef.current.streams) await st.stop().catch(() => {});
        captureRef.current = null;
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAddMarker = async () => {
    const state = captureRef.current;
    if (!adapter || !state || !capturing) return;
    const label = markerText.trim() || 'HOME pressionado';
    try {
      const before = Date.now();
      const uptime = (await adapter.shell('cat /proc/uptime')).trim();
      const after = Date.now();
      state.eventMarkers.push(
        JSON.stringify({
          label,
          host_utc_before_ms: before,
          device_proc_uptime: uptime,
          host_utc_after_ms: after,
          host_midpoint_utc_ms: Math.round((before + after) / 2),
        })
      );
      setLiveStats((s) => ({ ...s, markers: s.markers + 1 }));
      addLog(`Evento marcado: ${label}`, 'SUCCESS');
    } catch (err) {
      addLog(`Falha ao marcar evento: ${err instanceof Error ? err.message : String(err)}`, 'WARN');
    }
  };

  const handleFinishCapture = async () => {
    const state = captureRef.current;
    if (!adapter || !state || busy) return;
    setBusy(true);
    setCapturing(false);
    try {
      addLog('Encerrando fluxos de captura...');
      for (const st of state.streams) {
        await st.stop().catch(() => {});
      }

      if (state.probeStarted) {
        addLog('Sincronizando registros da Sonda interna...');
        await adapter.shell(`am startservice -n ${PROBE_PACKAGE}/.ProbeService -a ${PROBE_PACKAGE}.STOP`).catch(() => '');
        await new Promise((r) => setTimeout(r, 1100));
        const remote = `/sdcard/Android/data/${PROBE_PACKAGE}/files/sessions/${state.sessionId}.jsonl`;
        const pulled = await adapter.pullText(remote);
        if (pulled.found && pulled.text.trim()) {
          state.files['probe-internal.jsonl'] = pulled.text;
          addLog('Registros da Sonda sincronizados.', 'SUCCESS');
        } else {
          addLog('Sonda não gerou arquivo acessível nesta sessão.', 'WARN');
        }
      }

      addLog('Coletando estado final (post)...');
      const postFiles = await collectSnapshotFiles(adapter, 'post');
      Object.assign(state.files, postFiles);

      try {
        state.clockSyncs.push(await recordTimeSync(adapter, 'session_end'));
      } catch {
        // Ignore
      }

      const getText = state.geteventBuf.join('');
      const logText = state.logcatBuf.join('');
      const focusText = state.focusBuf.join('');
      state.files['getevent-live.txt'] = getText;
      state.files['logcat-live.txt'] = logText;
      state.files['focus-live.txt'] = focusText;
      state.files['clock-sync.jsonl'] = state.clockSyncs.join('\n') + (state.clockSyncs.length ? '\n' : '');
      if (state.eventMarkers.length > 0) {
        state.files['event-markers.jsonl'] = state.eventMarkers.join('\n') + '\n';
      }

      addLog('Analisando sessão e gerando ZIP...');
      const resp = await fetch('/api/analyze-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionName: `HOME_${state.sessionId}`,
          getevent: getText,
          logcat: logText,
          focusLive: focusText,
          keylayoutHits: state.files['input-keylayout-hits-pre.txt'] || '',
          probeJsonl: state.files['probe-internal.jsonl'] || '',
          clockSyncJsonl: state.files['clock-sync.jsonl'] || '',
          eventMarkersJsonl: state.files['event-markers.jsonl'] || '',
          discoveredFiles: Object.keys(state.files),
        }),
      });

      if (resp.ok) {
        const analysisResult: SessionAnalysisResult = await resp.json();
        state.files['RELATORIO.txt'] = analysisResult.artifacts.relatorioTxt;
        state.files['home-events-extract.txt'] = analysisResult.artifacts.homeEventsExtractTxt;
        state.files['home-event-decode.txt'] = analysisResult.artifacts.homeEventDecodeTxt;
        state.files['focus-events-extract.txt'] = analysisResult.artifacts.focusEventsExtractTxt;
        state.files['bridge-events-extract.txt'] = analysisResult.artifacts.bridgeEventsExtractTxt;
        if (analysisResult.artifacts.sondaResumoTxt) {
          state.files['SONDA-RESUMO.txt'] = analysisResult.artifacts.sondaResumoTxt;
        }
        if (analysisResult.artifacts.probeEventsCsv) {
          state.files['probe-events.csv'] = analysisResult.artifacts.probeEventsCsv;
        }

        const blob = await buildZipBlob(state.files);
        const zipName = `HOME_${state.sessionId}.zip`;
        const url = URL.createObjectURL(blob);
        setLastZip((prev) => {
          if (prev) URL.revokeObjectURL(prev.url);
          return { name: zipName, url };
        });

        addLog(`Sessão analisada e ZIP pronto: ${zipName}`, 'SUCCESS');
        onSessionAnalyzed(analysisResult);
      } else {
        const blob = await buildZipBlob(state.files);
        const zipName = `HOME_${state.sessionId}.zip`;
        setLastZip({ name: zipName, url: URL.createObjectURL(blob) });
        addLog('ZIP gerado localmente (falha ao enviar para o analisador).', 'WARN');
      }
    } catch (err) {
      addLog(err instanceof Error ? err.message : String(err), 'ERROR');
    } finally {
      captureRef.current = null;
      setBusy(false);
    }
  };

  const handleSnapshot = async () => {
    if (!adapter || busy || capturing) return;
    setBusy(true);
    try {
      const id = formatTimestampId();
      addLog('Coletando snapshot pontual (somente leitura)...');
      const files = await collectSnapshotFiles(adapter, 'now', (m) => addLog(m));
      const blob = await buildZipBlob(files);
      const name = `SNAPSHOT_${id}.zip`;
      const url = URL.createObjectURL(blob);
      setLastZip((prev) => {
        if (prev) URL.revokeObjectURL(prev.url);
        return { name, url };
      });
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      addLog(`Snapshot salvo: ${name}`, 'SUCCESS');
    } catch (err) {
      addLog(err instanceof Error ? err.message : String(err), 'ERROR');
    } finally {
      setBusy(false);
    }
  };

  const handleInstallProbe = async (file?: File, useLocal = false) => {
    if (!adapter || busy) return;
    setBusy(true);
    try {
      addLog('Instalando Sonda APK no Fire TV...');
      const out = await adapter.installApk(file, useLocal);
      addLog(out || 'Instalação concluída.', /success/i.test(out) ? 'SUCCESS' : 'INFO');
      await syncProbeBadge(adapter);
    } catch (err) {
      addLog(err instanceof Error ? err.message : String(err), 'ERROR');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenProbe = async () => {
    if (!adapter || busy) return;
    try {
      await adapter.shell(`monkey -p ${PROBE_PACKAGE} -c android.intent.category.LAUNCHER 1`);
      addLog('Abrindo Sonda no Fire TV.', 'SUCCESS');
    } catch (err) {
      addLog(err instanceof Error ? err.message : String(err), 'ERROR');
    }
  };

  const mins = Math.floor(elapsedSec / 60)
    .toString()
    .padStart(2, '0');
  const secs = (elapsedSec % 60).toString().padStart(2, '0');

  return (
    <div className="space-y-5">
      {/* Connection Card */}
      <div className="rounded-lg border border-[#1e293b] bg-[#111926] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-white">Conexão com o Fire TV</h2>
            <p className="mt-0.5 text-xs text-[#94a3b8]">
              Conecte pela rede (Ponte Local) ou diretamente pelo navegador via USB (WebUSB).
            </p>
          </div>

          <div className="flex gap-1 rounded-md border border-[#1e293b] bg-[#080d14] p-1">
            <button
              type="button"
              onClick={() => setTransportTab('wifi')}
              className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition ${
                transportTab === 'wifi' ? 'bg-[#38bdf8] text-[#081018]' : 'text-[#94a3b8] hover:text-white'
              }`}
            >
              <Wifi className="h-3.5 w-3.5" />
              Wi-Fi / Rede (Ponte Local)
            </button>
            <button
              type="button"
              onClick={() => setTransportTab('webusb')}
              className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition ${
                transportTab === 'webusb' ? 'bg-[#38bdf8] text-[#081018]' : 'text-[#94a3b8] hover:text-white'
              }`}
            >
              <Usb className="h-3.5 w-3.5" />
              USB Direto (WebUSB)
            </button>
          </div>
        </div>

        {transportTab === 'wifi' ? (
          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <a
                href="/api/local-bridge-script"
                download="Ponte-WiFi-ADB.bat"
                className="inline-flex items-center gap-1.5 rounded-md border border-[#263549] bg-[#1e2b3d] px-3 py-1.5 text-xs font-medium text-[#e2e8f0] hover:bg-[#293a52]"
              >
                <Download className="h-3.5 w-3.5 text-[#38bdf8]" />
                1. Baixar Ponte-WiFi-ADB.bat
              </a>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConnectBridge()}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0ea5e9] px-3 py-1.5 text-xs font-semibold text-[#081018] hover:bg-[#38bdf8] disabled:opacity-50"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {bridgeConnected ? 'Reconectar Ponte (127.0.0.1:8765)' : '2. Conectar à Ponte'}
              </button>
              {bridgeConnected && !bridgeAdbPath && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleBridgeDownloadAdb()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#f59e0b]/40 bg-[#451a03]/60 px-3 py-1.5 text-xs font-semibold text-[#fbbf24] hover:bg-[#78350f]/60"
                >
                  <Download className="h-3.5 w-3.5" />
                  Baixar ADB oficial
                </button>
              )}
              {bridgeConnected && (
                <span className="inline-flex items-center gap-1.5 text-xs text-[#4ade80]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Ponte ativa {bridgeAdbPath ? '· ADB pronto' : '· sem ADB'}
                </span>
              )}
            </div>

            {bridgeConnected && (
              <div className="grid gap-2 sm:grid-cols-12">
                <div className="flex gap-2 sm:col-span-5">
                  <input
                    type="text"
                    value={wifiAddress}
                    onChange={(e) => setWifiAddress(e.target.value)}
                    placeholder="192.168.1.50:5555"
                    className="w-full rounded-md border border-[#263549] bg-[#080d14] px-3 py-1.5 font-mono text-xs text-white focus:border-[#38bdf8] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleWifiDeviceConnect()}
                    className="rounded-md border border-[#263549] bg-[#1e2b3d] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#293a52] whitespace-nowrap"
                  >
                    Conectar IP
                  </button>
                </div>

                <div className="flex gap-2 sm:col-span-7">
                  <select
                    value={selectedSerial}
                    onChange={(e) => void handleSelectWifiSerial(e.target.value)}
                    className="w-full rounded-md border border-[#263549] bg-[#080d14] px-3 py-1.5 font-mono text-xs text-white"
                  >
                    {wifiDevices.length === 0 && <option value="">Nenhum dispositivo listado</option>}
                    {wifiDevices.map((d) => (
                      <option key={d.serial} value={d.serial}>
                        {d.serial} [{d.state}] {d.detail}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => bridgeRef.current && void refreshWifiDevices(bridgeRef.current)}
                    className="rounded-md border border-[#263549] bg-[#1e2b3d] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#293a52] whitespace-nowrap"
                  >
                    Atualizar
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-[#cbd5e1]">
              {isWebUsbSupported()
                ? 'Conecte o Fire TV/Android por cabo USB. Se o adb.exe estiver rodando no Windows, execute "adb kill-server" antes.'
                : 'Este navegador não oferece suporte a WebUSB. Utilize Chrome ou Edge ou mude para Wi-Fi / Ponte Local.'}
            </div>
            <button
              type="button"
              disabled={busy || !isWebUsbSupported()}
              onClick={() => void handleConnectWebUsb()}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0ea5e9] px-3.5 py-1.5 text-xs font-semibold text-[#081018] hover:bg-[#38bdf8] disabled:opacity-40"
            >
              <Usb className="h-3.5 w-3.5" />
              Parear dispositivo USB
            </button>
          </div>
        )}

        {/* Active Device & Sonda Status Bar */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#1e293b] pt-3 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5 text-[#cbd5e1]">
              <Smartphone className="h-3.5 w-3.5 text-[#38bdf8]" />
              {adapter ? <span className="font-mono text-white">{adapter.label}</span> : 'Nenhum dispositivo pronto'}
            </span>
            {adapter && (
              <span className={probeInstalled ? 'text-[#4ade80]' : 'text-[#fbbf24]'}>
                Sonda: {probeInstalled === null ? '—' : probeInstalled ? 'instalada' : 'não instalada'}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={apkInputRef}
              type="file"
              accept=".apk"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleInstallProbe(f, false);
                e.target.value = '';
              }}
            />
            {adapter && localProbeExists && adapter.mode === 'ws-bridge' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleInstallProbe(undefined, true)}
                className="rounded border border-[#38bdf8]/40 bg-[#16202e] px-2.5 py-1 text-xs font-medium text-[#38bdf8] hover:bg-[#1e2d40]"
              >
                Instalar Sonda (cache local)
              </button>
            )}
            <button
              type="button"
              disabled={!adapter || busy}
              onClick={() => apkInputRef.current?.click()}
              className="rounded border border-[#263549] bg-[#1e2b3d] px-2.5 py-1 text-xs font-medium text-[#e2e8f0] hover:bg-[#293a52] disabled:opacity-40"
            >
              Instalar APK...
            </button>
            <button
              type="button"
              disabled={!adapter || !probeInstalled || busy}
              onClick={() => void handleOpenProbe()}
              className="rounded border border-[#263549] bg-[#1e2b3d] px-2.5 py-1 text-xs font-medium text-[#e2e8f0] hover:bg-[#293a52] disabled:opacity-40"
            >
              Abrir Sonda
            </button>
          </div>
        </div>
      </div>

      {/* Capture Card */}
      <div className="relative overflow-hidden rounded-lg border border-[#1e293b] bg-[#111926] p-5 pl-6">
        <div className={`absolute inset-y-0 left-0 w-1 ${capturing ? 'bg-[#fbbf24]' : 'bg-[#38bdf8]'}`} />

        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Activity className={`h-4 w-4 ${capturing ? 'text-[#fbbf24]' : 'text-[#38bdf8]'}`} />
              <h3 className="text-sm font-semibold text-white">Captura HOME</h3>
            </div>
            <p className="mt-1 text-xs text-[#94a3b8]">
              Coleta passiva de <code className="text-[#cbd5e1]">getevent</code>,{' '}
              <code className="text-[#cbd5e1]">logcat</code>, <code className="text-[#cbd5e1]">focus-live</code>,{' '}
              <code className="text-[#cbd5e1]">dumpsys</code> e Sonda Android.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <select
              value={scenario}
              disabled={capturing}
              onChange={(e) => setScenario(e.target.value)}
              aria-label="Cenário do teste"
              className="rounded-md border border-[#263549] bg-[#080d14] px-2.5 py-1.5 text-xs text-[#e2e8f0] disabled:opacity-50"
            >
              {SCENARIOS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>

            <select
              value={maxSeconds}
              disabled={capturing}
              onChange={(e) => setMaxSeconds(Number(e.target.value))}
              aria-label="Limite de duração"
              className="rounded-md border border-[#263549] bg-[#080d14] px-2.5 py-1.5 text-xs text-[#e2e8f0] disabled:opacity-50"
            >
              {DURATION_OPTIONS.map((opt) => (
                <option key={opt.seconds} value={opt.seconds}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-4">
            <span className={`font-mono text-lg font-bold tabular-nums ${capturing ? 'text-[#fbbf24]' : 'text-[#38bdf8]'}`}>
              {mins}:{secs}
              {maxSeconds > 0 ? ` / ${String(Math.floor(maxSeconds / 60)).padStart(2, '0')}:00` : ' (manual)'}
            </span>
            <div className="flex flex-wrap gap-3 font-mono text-xs text-[#94a3b8] tabular-nums">
              <span>getevent: <strong className="text-white">{liveStats.getLines}</strong></span>
              <span>HOME: <strong className="text-[#4ade80]">{liveStats.homeHits}</strong></span>
              <span>focus: <strong className="text-white">{liveStats.focusSamples}</strong></span>
              <span>logcat: <strong className="text-white">{liveStats.logLines}</strong></span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!adapter || capturing || busy}
              onClick={() => void handleSnapshot()}
              className="rounded-md border border-[#263549] bg-[#1e2b3d] px-3 py-2 text-xs font-medium text-[#e2e8f0] hover:bg-[#293a52] disabled:opacity-40"
            >
              Snapshot
            </button>
            <button
              type="button"
              disabled={!adapter || capturing || busy}
              onClick={() => void handleStartCapture()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#34b48a] bg-[#1f8263] px-4 py-2 text-xs font-semibold text-white hover:bg-[#269b76] disabled:opacity-40"
            >
              <Play className="h-3.5 w-3.5" />
              Iniciar sessão
            </button>
            <button
              type="button"
              disabled={!capturing || busy}
              onClick={() => void handleFinishCapture()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#cd5c5c] bg-[#9e3f3f] px-4 py-2 text-xs font-semibold text-white hover:bg-[#b94b4b] disabled:opacity-40"
            >
              <Square className="h-3.5 w-3.5" />
              Finalizar e analisar
            </button>
          </div>
        </div>

        {/* Live Marker Bar while capturing */}
        {capturing && (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#1e293b] pt-3">
            <input
              type="text"
              value={markerText}
              onChange={(e) => setMarkerText(e.target.value)}
              placeholder="Descrição do evento observado..."
              className="min-w-[220px] flex-1 rounded-md border border-[#263549] bg-[#080d14] px-3 py-1.5 text-xs text-white focus:border-[#38bdf8] focus:outline-none"
            />
            {['HOME pressionado', 'Amazon apareceu', 'Projectivy apareceu'].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setMarkerText(preset)}
                className="rounded border border-[#263549] bg-[#16202e] px-2.5 py-1 text-[11px] text-[#cbd5e1] hover:text-white"
              >
                {preset}
              </button>
            ))}
            <button
              type="button"
              onClick={() => void handleAddMarker()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#8b70ba] bg-[#5f4a84] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#735b9e]"
            >
              <BookmarkPlus className="h-3.5 w-3.5" />
              Marcar ({liveStats.markers})
            </button>
          </div>
        )}
      </div>

      {/* Last Generated ZIP Banner */}
      {lastZip && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#34d399]/30 bg-[#064e3b]/30 px-4 py-3 text-xs">
          <div className="flex items-center gap-2 text-[#a7f3d0]">
            <FolderArchive className="h-4 w-4 text-[#34d399]" />
            <span>
              Pacote gerado: <strong className="font-mono text-white">{lastZip.name}</strong>
            </span>
          </div>
          <a
            href={lastZip.url}
            download={lastZip.name}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#10b981] px-3 py-1.5 text-xs font-semibold text-[#042f2e] hover:bg-[#34d399]"
          >
            <Download className="h-3.5 w-3.5" />
            Baixar ZIP
          </a>
        </div>
      )}

      {/* Activity Log */}
      <div className="rounded-lg border border-[#1e293b] bg-[#080d14] p-4">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-semibold text-white">Atividade da captura</span>
          <button
            type="button"
            onClick={() => setLogs([])}
            className="rounded border border-[#263549] bg-[#111926] px-2.5 py-1 text-[11px] text-[#94a3b8] hover:text-white"
          >
            Limpar log
          </button>
        </div>
        <div className="h-48 overflow-y-auto space-y-1 font-mono text-xs">
          {logs.map((item, i) => (
            <div
              key={i}
              className={
                item.level === 'SUCCESS'
                  ? 'text-[#4ade80]'
                  : item.level === 'WARN'
                    ? 'text-[#fbbf24]'
                    : item.level === 'ERROR'
                      ? 'text-[#f87171]'
                      : 'text-[#cbd5e1]'
              }
            >
              [{item.ts}] [{item.level}] {item.msg}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
