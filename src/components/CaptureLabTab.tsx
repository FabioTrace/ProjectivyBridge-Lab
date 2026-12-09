import React, { useEffect, useRef, useState } from 'react';
import type { EventMarkerEntry, LabInfo, SessionAnalysisResult } from '../types.ts';

interface LogEntry {
  time: string;
  level: 'INFO' | 'WARN' | 'SUCCESS' | 'ERROR';
  message: string;
}

interface CaptureLabTabProps {
  labInfo: LabInfo | null;
  onOpenCompare: () => void;
  onOpenSonda: () => void;
  onSessionAnalyzed: (result: SessionAnalysisResult) => void;
}

const MAX_CAPTURE_SECONDS = 120;

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60)
    .toString()
    .padStart(2, '0');
  const secs = (seconds % 60).toString().padStart(2, '0');
  return `${mins}:${secs} / limite 02:00`;
}

function nowStamp(): string {
  return new Date().toTimeString().slice(0, 8);
}

export const CaptureLabTab: React.FC<CaptureLabTabProps> = ({
  labInfo,
  onOpenCompare,
  onOpenSonda,
  onSessionAnalyzed,
}) => {
  const [devices, setDevices] = useState<string[]>([
    '192.168.49.38:5555  [offline]  (web-sandbox — conecte via ProjectivyBridge-Lab.exe no Windows)',
  ]);
  const [selectedDevice, setSelectedDevice] = useState<string>(
    '192.168.49.38:5555  [offline]  (web-sandbox — conecte via ProjectivyBridge-Lab.exe no Windows)'
  );
  const [statusText, setStatusText] = useState<string>('Verificando ADB...');
  const [statusTone, setStatusTone] = useState<'info' | 'warn' | 'success' | 'error'>('info');
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [capturing, setCapturing] = useState<boolean>(false);
  const [elapsed, setElapsed] = useState<number>(0);
  const [sessionMarkers, setSessionMarkers] = useState<EventMarkerEntry[]>([]);
  const [sessionStartMs, setSessionStartMs] = useState<number>(0);

  const [ipModalOpen, setIpModalOpen] = useState<boolean>(false);
  const [ipInput, setIpInput] = useState<string>('192.168.49.38:5555');
  const [markerModalOpen, setMarkerModalOpen] = useState<boolean>(false);
  const [markerInput, setMarkerInput] = useState<string>('HOME pressionado');

  const logEndRef = useRef<HTMLDivElement | null>(null);

  const addLog = (message: string, level: LogEntry['level'] = 'INFO') => {
    setLogs((prev) => [...prev, { time: nowStamp(), level, message }]);
  };

  useEffect(() => {
    if (!labInfo) return;
    if (labInfo.adbAvailable) {
      setStatusText('ADB detectado no host.');
      setStatusTone('success');
      addLog('Binário ADB detectado no sistema.', 'INFO');
    } else {
      setStatusText('ADB local indisponível neste navegador — use Analisador para ZIPs ou execute o modo passivo de marcadores.');
      setStatusTone('warn');
      addLog(
        'ADB não localizado neste ambiente web. Para capturar via USB/Wi-Fi do Fire TV, use ProjectivyBridge-Lab.exe no Windows e importe o ZIP gerado na aba Analisador de Sessão.',
        'WARN'
      );
    }
  }, [labInfo]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs]);

  useEffect(() => {
    if (!capturing) return;
    const id = window.setInterval(() => {
      setElapsed((prev) => {
        const next = prev + 1;
        if (next >= MAX_CAPTURE_SECONDS) {
          window.clearInterval(id);
          void finishSession(next);
          return MAX_CAPTURE_SECONDS;
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capturing, sessionMarkers, sessionStartMs]);

  const refreshDevices = () => {
    if (labInfo?.adbAvailable) {
      setStatusText('Lista ADB verificada.');
      setStatusTone('success');
      addLog('Consulta ADB concluída.', 'INFO');
    } else {
      setStatusText('Sem acesso direto a portas ADB locais a partir do servidor web.');
      setStatusTone('warn');
      addLog('Atualização ADB: execute ProjectivyBridge-Lab.exe localmente no Windows para listar dispositivos USB/rede.', 'WARN');
    }
  };

  const handleConnectIp = (e: React.FormEvent) => {
    e.preventDefault();
    const addr = ipInput.trim();
    if (!/^[\w.-]+:\d{1,5}$/.test(addr)) {
      addLog('Formato inválido. Use IP:porta, por exemplo 192.168.1.50:5555.', 'ERROR');
      return;
    }
    const label = `${addr}  [registrado]  ADB Wi-Fi (referência de sessão)`;
    setDevices((prev) => (prev.includes(label) ? prev : [label, ...prev]));
    setSelectedDevice(label);
    setIpModalOpen(false);
    addLog(`Endereço ADB registrado para referência da sessão: ${addr}`, 'INFO');
  };

  const startSession = () => {
    if (capturing) return;
    const now = Date.now();
    setSessionStartMs(now);
    setSessionMarkers([]);
    setElapsed(0);
    setCapturing(true);
    setStatusText('CAPTURANDO — pressione HOME no controle remoto e marque os eventos observados.');
    setStatusTone('warn');
    addLog('Coletando marcadores de tempo iniciais da sessão...', 'INFO');
    addLog('Captura iniciada. Faça os testes físicos e depois clique em Finalizar e gerar relatório.', 'INFO');
    addLog('Teste sugerido: HOME uma vez; duas vezes rapidamente; HOME já no Projectivy; HOME ao sair de outro app.', 'INFO');
  };

  const finishSession = async (finalElapsed?: number) => {
    setCapturing(false);
    const endMs = Date.now();
    const startMs = sessionStartMs || endMs - (finalElapsed ?? elapsed) * 1000;
    addLog('Encerrando sessão e gerando relatório preliminar...', 'INFO');

    const clockSyncJsonl = [
      JSON.stringify({
        marker: 'session_start',
        host_utc_before_ms: startMs,
        device_proc_uptime: 'web-marker-only',
        host_utc_after_ms: startMs,
        host_midpoint_utc_ms: startMs,
      }),
      JSON.stringify({
        marker: 'session_end',
        host_utc_before_ms: endMs,
        device_proc_uptime: 'web-marker-only',
        host_utc_after_ms: endMs,
        host_midpoint_utc_ms: endMs,
      }),
    ].join('\n');

    const eventMarkersJsonl = sessionMarkers.map((m) => JSON.stringify(m)).join('\n');

    try {
      const resp = await fetch('/api/analyze-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionName: `SESSAO_WEB_${new Date(startMs).toISOString().replace(/[:.]/g, '-').slice(0, 19)}`,
          clockSyncJsonl,
          eventMarkersJsonl,
          getevent: '',
          logcat: '',
          probeJsonl: '',
        }),
      });
      const result: SessionAnalysisResult = await resp.json();
      setStatusText('Captura finalizada. Relatório disponível no Analisador de Sessão.');
      setStatusTone('success');
      addLog(`Relatório da sessão gerado (${sessionMarkers.length} marcador(es) manual(is)).`, 'SUCCESS');
      onSessionAnalyzed(result);
    } catch {
      setStatusText('Falha ao gerar relatório da sessão.');
      setStatusTone('error');
      addLog('Erro ao enviar marcadores da sessão para o analisador.', 'ERROR');
    }
  };

  const handleAddMarker = (e: React.FormEvent) => {
    e.preventDefault();
    if (!capturing) return;
    const label = markerInput.trim();
    if (!label) return;
    const now = Date.now();
    const entry: EventMarkerEntry = {
      label,
      host_utc_before_ms: now,
      device_proc_uptime: `${((now - sessionStartMs) / 1000).toFixed(2)} (web-session)`,
      host_utc_after_ms: now,
      host_midpoint_utc_ms: now,
    };
    setSessionMarkers((prev) => [...prev, entry]);
    setMarkerModalOpen(false);
    addLog(`Evento marcado: ${label}`, 'SUCCESS');
  };

  const handleSnapshotInfo = () => {
    addLog(
      'Snapshot ADB completo (dumpsys input, window, activity, power, display, meminfo, getevent -lp) requer execução local do ProjectivyBridge-Lab.exe conectado ao Fire TV. Use a aba Analisador de Sessão para inspecionar um ZIP já coletado.',
      'WARN'
    );
  };

  const statusColorClass =
    statusTone === 'success'
      ? 'text-[#4ade80]'
      : statusTone === 'warn'
        ? 'text-[#fbbf24]'
        : statusTone === 'error'
          ? 'text-[#f87171]'
          : 'text-[#69bfff]';

  return (
    <div className="space-y-5">
      {/* Device Bar */}
      <div className="rounded border border-[#2a384d] bg-[#192331] p-4">
        <label className="mb-2 block text-xs font-semibold tracking-wider text-[#aebed2] uppercase">
          Fire Stick conectado
        </label>
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={selectedDevice}
            onChange={(e) => setSelectedDevice(e.target.value)}
            className="min-w-[260px] flex-1 rounded border border-[#32435b] bg-[#0f1620] px-3 py-2 text-sm text-[#e6ecf4] focus:border-[#69bfff] focus:outline-none"
          >
            {devices.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={refreshDevices}
            className="rounded border border-[#3a4d68] bg-[#243245] px-3.5 py-2 text-sm font-medium text-[#e6ecf4] hover:bg-[#2f4159]"
          >
            Atualizar
          </button>
          <button
            type="button"
            onClick={() => setIpModalOpen(true)}
            className="rounded border border-[#3a4d68] bg-[#243245] px-3.5 py-2 text-sm font-medium text-[#e6ecf4] hover:bg-[#2f4159]"
          >
            Conectar IP
          </button>
          <button
            type="button"
            onClick={() =>
              addLog(
                'No Windows, o ProjectivyBridge-Lab.exe localiza automaticamente adb.exe ou baixa Android Platform-Tools oficiais.',
                'INFO'
              )
            }
            className="rounded border border-[#3a4d68] bg-[#243245] px-3.5 py-2 text-sm font-medium text-[#e6ecf4] hover:bg-[#2f4159]"
          >
            Localizar ADB
          </button>
        </div>
      </div>

      {/* CAPTURA HOME Card */}
      <div className="rounded border border-[#2a384d] bg-[#1c2635] p-5">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-start">
          <div className="space-y-2">
            <h2 className="text-base font-bold tracking-wide text-white uppercase">CAPTURA HOME</h2>
            <p className="max-w-3xl text-sm leading-relaxed text-[#b7c6d8]">
              Inicie a sessão e pressione o HOME físico. O laboratório registra marcadores manuais e alinha com os arquivos{' '}
              <code className="text-[#69bfff]">getevent</code>, <code className="text-[#69bfff]">logcat</code>,{' '}
              <code className="text-[#69bfff]">dumpsys</code> e <code className="text-[#69bfff]">probe-internal.jsonl</code>{' '}
              coletados pelo APK Sonda e pelo ADB no Windows.
            </p>
            <p className="text-xs text-[#8da2bc]">
              Sequência: HOME uma vez • duas vezes rapidamente • HOME já no Projectivy • HOME após abrir outro aplicativo.
            </p>
          </div>
          <div className="shrink-0 text-right">
            <div className="font-mono text-lg font-semibold text-[#69bfff]">{formatTimer(elapsed)}</div>
            <div className="mt-1 text-xs text-[#8da2bc]">
              Marcadores nesta sessão: <span className="font-semibold text-white">{sessionMarkers.length}</span>
            </div>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-3">
          <button
            type="button"
            disabled={capturing}
            onClick={startSession}
            className="rounded bg-[#1f8263] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#259974] disabled:cursor-not-allowed disabled:opacity-45"
          >
            Iniciar sessão
          </button>
          <button
            type="button"
            disabled={!capturing}
            onClick={() => void finishSession()}
            className="rounded bg-[#974545] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#ad5050] disabled:cursor-not-allowed disabled:opacity-45"
          >
            Finalizar e gerar relatório
          </button>
        </div>
      </div>

      {/* Action Buttons + Status */}
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          disabled={capturing}
          onClick={handleSnapshotInfo}
          className="rounded bg-[#2f445c] px-4 py-2 text-sm font-medium text-white hover:bg-[#3a5472] disabled:opacity-45"
        >
          Snapshot
        </button>
        <button
          type="button"
          onClick={onOpenCompare}
          className="rounded bg-[#2f445c] px-4 py-2 text-sm font-medium text-white hover:bg-[#3a5472]"
        >
          Comparar versões
        </button>
        <button
          type="button"
          onClick={() => {
            addLog(
              'O código-fonte da Sonda (com.projectivybridge.labprobe) está disponível na aba Sonda Android. No Windows, clique em Instalar sonda APK no ProjectivyBridge-Lab.exe.',
              'INFO'
            );
            onOpenSonda();
          }}
          className="rounded bg-[#1f6978] px-4 py-2 text-sm font-medium text-white hover:bg-[#257d8f]"
        >
          Instalar sonda APK
        </button>
        <button
          type="button"
          onClick={onOpenSonda}
          className="rounded bg-[#1f6978] px-4 py-2 text-sm font-medium text-white hover:bg-[#257d8f]"
        >
          Abrir sonda
        </button>
        <button
          type="button"
          onClick={() => {
            if (!capturing) {
              addLog('Inicie uma sessão antes de marcar um evento.', 'WARN');
              return;
            }
            setMarkerInput('HOME pressionado');
            setMarkerModalOpen(true);
          }}
          className="rounded bg-[#695389] px-4 py-2 text-sm font-medium text-white hover:bg-[#7b629f]"
        >
          Marcar evento
        </button>
        <span className={`ml-auto text-sm font-medium ${statusColorClass}`}>{statusText}</span>
      </div>

      {/* ATIVIDADE DO LABORATÓRIO */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-xs font-bold tracking-wider text-[#e6ecf4] uppercase">ATIVIDADE DO LABORATÓRIO</h3>
          <button
            type="button"
            onClick={() => setLogs([])}
            className="text-xs text-[#8da2bc] hover:text-white"
          >
            Limpar console
          </button>
        </div>
        <div className="h-60 overflow-y-auto rounded border border-[#2a384d] bg-[#0b1018] p-3 font-mono text-xs leading-relaxed text-[#ceddee]">
          {logs.length === 0 ? (
            <div className="text-[#64748b]">Aguardando atividade do laboratório...</div>
          ) : (
            logs.map((entry, idx) => {
              const color =
                entry.level === 'ERROR'
                  ? 'text-[#f87171]'
                  : entry.level === 'WARN'
                    ? 'text-[#fbbf24]'
                    : entry.level === 'SUCCESS'
                      ? 'text-[#4ade80]'
                      : 'text-[#ceddee]';
              return (
                <div key={idx} className={color}>
                  [{entry.time}] [{entry.level}] {entry.message}
                </div>
              );
            })
          )}
          <div ref={logEndRef} />
        </div>
        <p className="mt-2 text-xs text-[#8495aa]">
          Modo passivo • Sem root • Sem limpeza de RAM • A sonda é opcional • Use a aba Analisador de Sessão para processar arquivos ZIP ou logs coletados via ADB.
        </p>
      </div>

      {/* IP Modal */}
      {ipModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={handleConnectIp}
            className="w-full max-w-md rounded border border-[#32435b] bg-[#192331] p-5 shadow-2xl"
          >
            <h3 className="text-base font-semibold text-white">Conectar por ADB Wi-Fi</h3>
            <p className="mt-1 text-sm text-[#aebed2]">Informe o IP e a porta (ex.: 192.168.1.50:5555):</p>
            <input
              type="text"
              value={ipInput}
              onChange={(e) => setIpInput(e.target.value)}
              className="mt-3 w-full rounded border border-[#3a4d68] bg-[#0f1620] px-3 py-2 text-sm text-white focus:border-[#69bfff] focus:outline-none"
              autoFocus
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIpModalOpen(false)}
                className="rounded border border-[#3a4d68] bg-[#243245] px-4 py-1.5 text-sm text-[#e6ecf4]"
              >
                Cancelar
              </button>
              <button type="submit" className="rounded bg-[#1f6978] px-4 py-1.5 text-sm font-medium text-white">
                Conectar
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Event Marker Modal */}
      {markerModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={handleAddMarker}
            className="w-full max-w-md rounded border border-[#32435b] bg-[#192331] p-5 shadow-2xl"
          >
            <h3 className="text-base font-semibold text-white">Marcar evento observado</h3>
            <p className="mt-1 text-sm text-[#aebed2]">
              O que acabou de acontecer? (ex.: HOME pressionado, Amazon apareceu, Projectivy apareceu)
            </p>
            <input
              type="text"
              value={markerInput}
              onChange={(e) => setMarkerInput(e.target.value)}
              className="mt-3 w-full rounded border border-[#3a4d68] bg-[#0f1620] px-3 py-2 text-sm text-white focus:border-[#69bfff] focus:outline-none"
              autoFocus
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setMarkerModalOpen(false)}
                className="rounded border border-[#3a4d68] bg-[#243245] px-4 py-1.5 text-sm text-[#e6ecf4]"
              >
                Cancelar
              </button>
              <button type="submit" className="rounded bg-[#695389] px-4 py-1.5 text-sm font-medium text-white">
                Registrar
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
