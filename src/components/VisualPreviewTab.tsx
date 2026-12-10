import React, { useEffect, useState } from 'react';
import type { LabInfo, SondaSourceFile } from '../types.ts';

interface VisualPreviewTabProps {
  labInfo: LabInfo | null;
}

export const VisualPreviewTab: React.FC<VisualPreviewTabProps> = ({ labInfo }) => {
  const [subMode, setSubMode] = useState<'preview' | 'sources'>('preview');
  const [sources, setSources] = useState<SondaSourceFile[]>([]);
  const [selectedPath, setSelectedPath] = useState<string>('');

  // Windows preview state
  const [capturing, setCapturing] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [winLog, setWinLog] = useState<string[]>([
    '[15:00:01] [INFO] Prévia visual carregada.',
    '[15:00:01] [INFO] Sonda: instalada (simulado para teste visual).',
  ]);

  // Sonda TV preview state
  const [usageGranted, setUsageGranted] = useState(true);
  const [a11yEnabled, setA11yEnabled] = useState(false);
  const [probeActive, setProbeActive] = useState(false);
  const [focusedBtn, setFocusedBtn] = useState<number>(2);
  const [eventCount, setEventCount] = useState<number>(4);

  useEffect(() => {
    const load = async () => {
      const resp = await fetch('/api/sonda-sources');
      if (!resp.ok) return;
      const data: SondaSourceFile[] = await resp.json();
      setSources(data);
      if (data.length > 0) setSelectedPath(data[0].path);
    };
    void load();
  }, []);

  useEffect(() => {
    if (!capturing) return;
    const id = window.setInterval(() => {
      setElapsed((s) => (s >= 120 ? 0 : s + 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [capturing]);

  useEffect(() => {
    if (!probeActive) return;
    const id = window.setInterval(() => {
      setEventCount((c) => c + 1);
    }, 2000);
    return () => window.clearInterval(id);
  }, [probeActive]);

  const mins = Math.floor(elapsed / 60).toString().padStart(2, '0');
  const secs = (elapsed % 60).toString().padStart(2, '0');
  const activeSource = sources.find((s) => s.path === selectedPath);

  const pushWinLog = (line: string) => {
    const t = new Date().toTimeString().slice(0, 8);
    setWinLog((prev) => [...prev.slice(-14), `[${t}] ${line}`]);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#334155] bg-[#111926] px-4 py-3">
        <div className="text-xs text-[#cbd5e1]">
          <strong className="text-[#fbbf24]">Apenas para testes visuais:</strong> esta aba reproduz o visual das interfaces Windows
          e Android TV. Capturas ADB reais e instalação do APK são feitas pelo <code className="text-[#38bdf8]">ProjectivyBridge-Lab.exe</code>.
        </div>
        <div className="flex gap-1 rounded-md border border-[#1e293b] bg-[#080d14] p-1">
          <button
            type="button"
            onClick={() => setSubMode('preview')}
            className={`rounded px-3 py-1 text-xs font-medium transition whitespace-nowrap shrink-0 ${
              subMode === 'preview' ? 'bg-[#38bdf8] text-[#081018]' : 'text-[#94a3b8] hover:text-white'
            }`}
          >
            Prévia das UIs
          </button>
          <button
            type="button"
            onClick={() => setSubMode('sources')}
            className={`rounded px-3 py-1 text-xs font-medium transition whitespace-nowrap shrink-0 ${
              subMode === 'sources' ? 'bg-[#38bdf8] text-[#081018]' : 'text-[#94a3b8] hover:text-white'
            }`}
          >
            Código Sonda (/Sonda)
          </button>
        </div>
      </div>

      {subMode === 'sources' ? (
        <div className="rounded-lg border border-[#1e293b] bg-[#111926] p-4 space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {sources.map((src) => (
              <button
                key={src.path}
                type="button"
                onClick={() => setSelectedPath(src.path)}
                className={`rounded px-2.5 py-1 font-mono text-xs whitespace-nowrap shrink-0 ${
                  selectedPath === src.path
                    ? 'bg-[#38bdf8] font-semibold text-[#081018]'
                    : 'border border-[#263549] bg-[#080d14] text-[#94a3b8] hover:text-white'
                }`}
              >
                {src.name}
              </button>
            ))}
          </div>
          <pre className="h-[520px] overflow-auto rounded-lg border border-[#1e293b] bg-[#080d14] p-4 font-mono text-xs leading-relaxed text-[#cbd5e1]">
            {activeSource?.content || 'Carregando...'}
          </pre>
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Windows Desktop Preview */}
          <div className="rounded-lg border border-[#263549] bg-[#0e141d] overflow-hidden lg:col-span-7">
            <div className="flex items-center justify-between border-b border-[#263549] bg-[#16202e] px-4 py-3">
              <div>
                <div className="text-sm font-semibold text-white">ProjectivyBridge Lab</div>
                <div className="text-[11px] text-[#94a3b8]">Diagnóstico passivo Fire TV · ADB + Sonda Android</div>
              </div>
              <span className="font-mono text-xs font-semibold text-[#38bdf8]">v{labInfo?.version ?? '0.2.7'}</span>
            </div>

            <div className="space-y-3 p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#94a3b8]">Dispositivo ADB</span>
                <span className="text-[#38bdf8]">Sonda: instalada</span>
              </div>
              <div className="rounded border border-[#263549] bg-[#16202e] px-3 py-1.5 font-mono text-xs text-white">
                192.168.49.38:5555 [device] FireTVStick
              </div>

              <div className="rounded border border-[#263549] bg-[#16202e] p-3.5">
                <div className="text-xs font-semibold text-white">Captura HOME</div>
                <div className="mt-1 text-[11px] text-[#94a3b8]">
                  Inicie a sessão, execute o cenário no controle e finalize para gerar o ZIP.
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-sm font-semibold text-[#38bdf8] tabular-nums">
                    {mins}:{secs} / 02:00
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={capturing}
                      onClick={() => {
                        setCapturing(true);
                        setElapsed(0);
                        pushWinLog('[INFO] Captura visual iniciada (getevent + logcat + focus-live).');
                      }}
                      className="rounded border border-[#34b48a] bg-[#1f8263] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
                    >
                      Iniciar sessão
                    </button>
                    <button
                      type="button"
                      disabled={!capturing}
                      onClick={() => {
                        setCapturing(false);
                        pushWinLog('[SUCCESS] Sessão encerrada e ZIP gerado.');
                      }}
                      className="rounded border border-[#cd5c5c] bg-[#9e3f3f] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
                    >
                      Finalizar e gerar relatório
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {['Snapshot', 'Comparar 2.8.2 × 2.9.0', 'Instalar Sonda', 'Marcar evento'].map((lbl) => (
                  <button
                    key={lbl}
                    type="button"
                    onClick={() => pushWinLog(`[INFO] Ação visual: ${lbl}`)}
                    className="rounded border border-[#263549] bg-[#1e2b3d] px-2.5 py-1 text-[11px] text-[#e2e8f0] hover:bg-[#293a52]"
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <div className="h-32 overflow-y-auto rounded border border-[#263549] bg-[#0b1018] p-2.5 font-mono text-[11px] text-[#cbd5e1]">
                {winLog.map((l, i) => (
                  <div key={i}>{l}</div>
                ))}
              </div>
            </div>
          </div>

          {/* Android TV Sonda Preview */}
          <div className="rounded-lg border border-[#263549] bg-[#0e141d] p-5 lg:col-span-5">
            <div className="text-base font-bold text-white">Bridge Lab Probe</div>
            <div className="text-xs text-[#94a3b8]">Coleta passiva local · sem root · sem interceptação de HOME</div>

            <div className="mt-3 space-y-1 rounded-lg border border-[#263549] bg-[#16202e] p-3 text-xs">
              <div className={usageGranted ? 'text-[#4ade80]' : 'text-[#fbbf24]'}>
                Usage Stats: {usageGranted ? 'Concedido' : 'Pendente'}
              </div>
              <div className={a11yEnabled ? 'text-[#4ade80]' : 'text-[#94a3b8]'}>
                Acessibilidade: {a11yEnabled ? 'Ativa' : 'Opcional (desligada)'}
              </div>
              <div className="font-mono text-[#38bdf8] tabular-nums">RAM livre: 412 / 1024 MB · PSS: 8420 KB</div>
              <div className="font-mono text-white tabular-nums">
                Sessão: preview ({eventCount} eventos){probeActive ? ' · Ativa' : ''}
              </div>
            </div>

            <div className="mt-3 space-y-2">
              {[
                {
                  label: 'Conceder Usage Stats',
                  bg: 'bg-[#1e2b3d]',
                  onClick: () => setUsageGranted((v) => !v),
                },
                {
                  label: 'Configurar Acessibilidade (opcional)',
                  bg: 'bg-[#1e2b3d]',
                  onClick: () => setA11yEnabled((v) => !v),
                },
                {
                  label: 'Iniciar coleta local',
                  bg: 'bg-[#1f8263]',
                  onClick: () => setProbeActive(true),
                },
                {
                  label: 'Parar coleta local',
                  bg: 'bg-[#9e3f3f]',
                  onClick: () => setProbeActive(false),
                },
                {
                  label: 'Limpar sessões antigas',
                  bg: 'bg-[#1e2b3d]',
                  onClick: () => {
                    setProbeActive(false);
                    setEventCount(0);
                  },
                },
              ].map((btn, idx) => (
                <button
                  key={btn.label}
                  type="button"
                  onFocus={() => setFocusedBtn(idx)}
                  onMouseEnter={() => setFocusedBtn(idx)}
                  onClick={() => {
                    setFocusedBtn(idx);
                    btn.onClick();
                  }}
                  className={`w-full rounded-md border px-3.5 py-2 text-left text-xs font-semibold text-white transition ${
                    btn.bg
                  } ${focusedBtn === idx ? 'border-[#38bdf8] ring-1 ring-[#38bdf8]' : 'border-[#263549]'}`}
                >
                  {btn.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
