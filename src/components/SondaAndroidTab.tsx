import React, { useEffect, useState } from 'react';
import type { LabInfo, SondaSourceFile } from '../types.ts';

interface SondaAndroidTabProps {
  labInfo: LabInfo | null;
}

export const SondaAndroidTab: React.FC<SondaAndroidTabProps> = ({ labInfo }) => {
  const [sources, setSources] = useState<SondaSourceFile[]>([]);
  const [selectedPath, setSelectedPath] = useState<string>('');
  const [usageGranted, setUsageGranted] = useState<boolean>(false);
  const [accessibilityOn, setAccessibilityOn] = useState<boolean>(false);
  const [probeActive, setProbeActive] = useState<boolean>(false);
  const [probeStatusMsg, setProbeStatusMsg] = useState<string>('');
  const [probeLines, setProbeLines] = useState<string[]>([]);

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
    if (!probeActive) return;
    const emitSample = () => {
      const now = Date.now();
      const row = {
        wall_time_ms: now,
        elapsed_realtime_ms: Math.round(performance.now()),
        session_id: 'manual_preview',
        source: 'android_probe',
        type: 'memory_sample',
        data: {
          avail_mem_bytes: 412000000,
          total_mem_bytes: 1024000000,
          low_memory: false,
          probe_pss_kb: 8420,
          api: labInfo?.targetSdk ?? 28,
        },
      };
      setProbeLines((prev) => [...prev.slice(-20), JSON.stringify(row)]);
    };
    emitSample();
    const id = window.setInterval(emitSample, 2000);
    return () => window.clearInterval(id);
  }, [probeActive, labInfo]);

  const activeSource = sources.find((s) => s.path === selectedPath);

  const defaultStatus = `Sonda local pronta
Acesso a Usage Stats: ${usageGranted ? 'concedido' : 'não concedido'}
Acessibilidade: ${accessibilityOn ? 'ativa (opcional)' : 'configure opcionalmente nas configurações do Fire TV.'}

A sonda não intercepta diretamente a tecla HOME. Registra amostras de memória e eventos de atividade/janela que o sistema disponibilizar.`;

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      {/* Interactive Replica of MainActivity.java */}
      <div className="space-y-4 lg:col-span-5">
        <div className="rounded border border-[#2a384d] bg-[#121822] p-6 shadow-lg">
          <div className="text-xl font-bold tracking-wide text-white">BRIDGE LAB · SONDA</div>
          <div className="mt-1 text-xs text-[#cbd5e1]">
            Coleta local complementar — modo passivo ({labInfo?.probePackage ?? 'com.projectivybridge.labprobe'})
          </div>
          <div className="mt-1 text-[11px] text-[#69bfff]">
            minSdk {labInfo?.minSdk ?? 23} • targetSdk {labInfo?.targetSdk ?? 28} • compileSdk {labInfo?.compileSdk ?? 35} • v
            {labInfo?.probeVersionName ?? '0.2.7'}
          </div>

          <pre className="mt-4 whitespace-pre-wrap rounded bg-[#192331] p-3 font-sans text-xs leading-relaxed text-white">
            {probeStatusMsg || defaultStatus}
          </pre>

          <div className="mt-4 flex flex-col gap-2">
            <button
              type="button"
              onClick={() => {
                setUsageGranted((v) => !v);
                setProbeStatusMsg('');
              }}
              className="rounded border border-[#3a4d68] bg-[#243245] px-4 py-2 text-left text-sm text-white hover:bg-[#2f4159]"
            >
              Conceder acesso a Usage Stats ({usageGranted ? 'simulado: ON' : 'simulado: OFF'})
            </button>
            <button
              type="button"
              onClick={() => {
                setAccessibilityOn((v) => !v);
                setProbeStatusMsg('');
              }}
              className="rounded border border-[#3a4d68] bg-[#243245] px-4 py-2 text-left text-sm text-white hover:bg-[#2f4159]"
            >
              Configurar acessibilidade (opcional) ({accessibilityOn ? 'simulado: ON' : 'simulado: OFF'})
            </button>
            <button
              type="button"
              onClick={() => {
                setProbeActive(true);
                setProbeStatusMsg('Coleta ativa. Para interromper, use o botão abaixo.');
                setProbeLines((prev) => [
                  ...prev,
                  JSON.stringify({
                    wall_time_ms: Date.now(),
                    session_id: 'manual_preview',
                    source: 'android_probe',
                    type: 'service_started',
                    data: { api: labInfo?.targetSdk ?? 28 },
                  }),
                ]);
              }}
              className="rounded bg-[#1f8263] px-4 py-2 text-left text-sm font-medium text-white hover:bg-[#259974]"
            >
              Iniciar coleta local
            </button>
            <button
              type="button"
              onClick={() => {
                setProbeActive(false);
                setProbeStatusMsg('');
                setProbeLines((prev) => [
                  ...prev,
                  JSON.stringify({
                    wall_time_ms: Date.now(),
                    session_id: 'manual_preview',
                    source: 'android_probe',
                    type: 'service_stopped',
                    data: { reason: 'requested' },
                  }),
                ]);
              }}
              className="rounded bg-[#974545] px-4 py-2 text-left text-sm font-medium text-white hover:bg-[#ad5050]"
            >
              Parar coleta local
            </button>
            <button
              type="button"
              onClick={() =>
                setProbeStatusMsg(
                  'Os registros ficam em Android/data/com.projectivybridge.labprobe/files/sessions. O Laboratório Windows pode baixá-los via ADB.'
                )
              }
              className="rounded border border-[#3a4d68] bg-[#243245] px-4 py-2 text-left text-sm text-white hover:bg-[#2f4159]"
            >
              Abrir pasta de dados
            </button>
          </div>
        </div>

        <div className="rounded border border-[#2a384d] bg-[#0b1018] p-3">
          <div className="mb-1.5 text-xs font-semibold text-[#69bfff]">
            Saída JSONL (esquema ProbeLog.java — simulação local no navegador)
          </div>
          <div className="h-36 overflow-y-auto font-mono text-[11px] leading-relaxed text-[#ceddee]">
            {probeLines.length === 0 ? (
              <span className="text-[#64748b]">Clique em Iniciar coleta local para visualizar linhas JSONL.</span>
            ) : (
              probeLines.map((l, idx) => <div key={idx}>{l}</div>)
            )}
          </div>
        </div>
      </div>

      {/* Source Inspector */}
      <div className="rounded border border-[#2a384d] bg-[#192331] p-4 lg:col-span-7">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold tracking-wider text-white uppercase">
            Código-fonte da Sonda Android (/Sonda)
          </h2>
          <span className="text-xs text-[#8da2bc]">Compilação APK nativa via Gradle/Android SDK no GitHub Actions</span>
        </div>

        <div className="mb-3 flex flex-wrap gap-1.5">
          {sources.map((src) => (
            <button
              key={src.path}
              type="button"
              onClick={() => setSelectedPath(src.path)}
              className={`rounded px-2.5 py-1 font-mono text-xs ${
                selectedPath === src.path
                  ? 'bg-[#69bfff] font-semibold text-[#0b1018]'
                  : 'border border-[#32435b] bg-[#121822] text-[#aebed2] hover:text-white'
              }`}
            >
              {src.name}
            </button>
          ))}
        </div>

        <pre className="h-[500px] overflow-auto rounded border border-[#2a384d] bg-[#0b1018] p-4 font-mono text-xs leading-relaxed text-[#ceddee]">
          {activeSource?.content || 'Carregando código-fonte...'}
        </pre>
      </div>
    </div>
  );
};
