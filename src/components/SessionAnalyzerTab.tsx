import React, { useMemo, useState } from 'react';
import { Download, Search, Upload, X } from 'lucide-react';
import type { SessionAnalysisResult } from '../types.ts';

interface SessionAnalyzerTabProps {
  analysis: SessionAnalysisResult | null;
  loading: boolean;
  onAnalysisChange: (result: SessionAnalysisResult) => void;
  onUploadZip: (file: File) => void;
  onLoadSample: () => void;
}

function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const MemoryChart: React.FC<{ analysis: SessionAnalysisResult }> = ({ analysis }) => {
  const samples = useMemo(
    () =>
      analysis.probeRows.filter(
        (r) => r.type === 'memory_sample' && r.avail_mem_bytes !== undefined && r.avail_mem_bytes > 0
      ),
    [analysis.probeRows]
  );

  if (samples.length < 2) return null;

  const width = 640;
  const height = 132;
  const padX = 16;
  const padY = 16;

  const valuesMb = samples.map((s) => (s.avail_mem_bytes || 0) / (1024 * 1024));
  const minMb = Math.min(...valuesMb);
  const maxMb = Math.max(...valuesMb);
  const span = Math.max(maxMb - minMb, 10);

  const points = samples
    .map((s, idx) => {
      const x = padX + (idx / (samples.length - 1)) * (width - padX * 2);
      const val = (s.avail_mem_bytes || 0) / (1024 * 1024);
      const y = height - padY - ((val - minMb) / span) * (height - padY * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const latest = valuesMb[valuesMb.length - 1];
  const latestPss = samples[samples.length - 1].probe_pss_kb;

  return (
    <div className="rounded-lg border border-[#1e293b] bg-[#111926] p-4">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-xs font-semibold text-[#cbd5e1]">Memória disponível (Sonda)</h4>
        <div className="font-mono text-xs text-[#94a3b8] tabular-nums">
          Mín {minMb.toFixed(0)} MB · Máx {maxMb.toFixed(0)} MB · Atual {latest.toFixed(0)} MB
          {latestPss !== undefined ? ` · PSS ${latestPss} KB` : ''}
        </div>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="h-28 w-full overflow-visible">
        <line x1={padX} y1={padY} x2={width - padX} y2={padY} stroke="#1e293b" strokeDasharray="3 3" />
        <line x1={padX} y1={height - padY} x2={width - padX} y2={height - padY} stroke="#1e293b" />
        <polyline fill="none" stroke="#38bdf8" strokeWidth="2.2" points={points} />
        {samples.map((s, idx) => {
          const x = padX + (idx / (samples.length - 1)) * (width - padX * 2);
          const val = (s.avail_mem_bytes || 0) / (1024 * 1024);
          const y = height - padY - ((val - minMb) / span) * (height - padY * 2);
          return <circle key={idx} cx={x} cy={y} r="3" fill="#38bdf8" />;
        })}
      </svg>
    </div>
  );
};

export const SessionAnalyzerTab: React.FC<SessionAnalyzerTabProps> = ({
  analysis,
  loading,
  onAnalysisChange,
  onUploadZip,
  onLoadSample,
}) => {
  const [showManual, setShowManual] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [geteventText, setGeteventText] = useState('');
  const [logcatText, setLogcatText] = useState('');
  const [probeText, setProbeText] = useState('');
  const [focusText, setFocusText] = useState('');
  const [sourceFilter, setSourceFilter] = useState<
    'all' | 'getevent' | 'logcat' | 'focus' | 'bridge' | 'probe' | 'marker' | 'sync'
  >('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeView, setActiveView] = useState<
    'relatorio' | 'timeline' | 'decode' | 'focus' | 'bridge' | 'probe' | 'logcat'
  >('relatorio');

  const handleRawAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const resp = await fetch('/api/analyze-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionName: 'Entrada manual',
          getevent: geteventText,
          logcat: logcatText,
          probeJsonl: probeText,
          focusLive: focusText,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Falha ao processar logs.');
      onAnalysisChange(data);
      setShowManual(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao analisar logs.');
    }
  };

  const filteredTimeline = useMemo(() => {
    if (!analysis) return [];
    const q = searchQuery.trim().toLowerCase();
    return analysis.timeline.filter((item) => {
      if (sourceFilter !== 'all' && item.source !== sourceFilter) return false;
      if (!q) return true;
      return (
        item.summary.toLowerCase().includes(q) ||
        (item.detail && item.detail.toLowerCase().includes(q)) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [analysis, sourceFilter, searchQuery]);

  const exportTimelineCsv = () => {
    if (!analysis) return;
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const rows = [
      'time,source,category,summary,detail',
      ...filteredTimeline.map((t) =>
        [esc(t.displayTime), esc(t.source), esc(t.category), esc(t.summary), esc(t.detail || '')].join(',')
      ),
    ];
    downloadTextFile('timeline-alinhada.csv', rows.join('\n'), 'text/csv;charset=utf-8');
  };

  return (
    <div className="space-y-5">
      {/* Compact Dropzone Bar */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const f = e.dataTransfer.files?.[0];
          if (f) onUploadZip(f);
        }}
        className={`flex flex-wrap items-center justify-between gap-4 rounded-lg border px-5 py-4 transition-colors ${
          dragOver ? 'border-[#38bdf8] bg-[#162436]' : 'border-[#1e293b] bg-[#111926]'
        }`}
      >
        <div>
          <div className="text-sm font-semibold text-white">Importar sessão HOME_*.zip</div>
          <div className="mt-0.5 text-xs text-[#94a3b8]">
            Arraste o ZIP gerado pelo aplicativo Windows ou cole trechos manuais de log.
          </div>
          {error && <div className="mt-1.5 text-xs text-[#f87171]">{error}</div>}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-md bg-[#0ea5e9] px-4 py-2 text-xs font-semibold text-[#081018] transition hover:bg-[#38bdf8] whitespace-nowrap shrink-0">
            <Upload className="h-3.5 w-3.5" />
            Selecionar ZIP
            <input
              type="file"
              accept=".zip"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onUploadZip(f);
              }}
            />
          </label>
          <button
            type="button"
            onClick={() => setShowManual((v) => !v)}
            className="rounded-md border border-[#263549] bg-[#16202e] px-3.5 py-2 text-xs font-medium text-[#e2e8f0] hover:bg-[#1e2b3d] whitespace-nowrap shrink-0"
          >
            {showManual ? 'Fechar entrada manual' : 'Colar logs'}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={onLoadSample}
            className="rounded-md border border-[#263549] bg-[#16202e] px-3.5 py-2 text-xs font-medium text-[#e2e8f0] hover:bg-[#1e2b3d] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {loading ? 'Carregando...' : 'Sessão de exemplo'}
          </button>
        </div>
      </div>

      {/* Collapsible Manual Log Paste */}
      {showManual && (
        <form onSubmit={handleRawAnalyze} className="rounded-lg border border-[#1e293b] bg-[#111926] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-white">Decodificar trechos manuais</span>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="rounded-md bg-[#16a34a] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#15803d]"
              >
                Analisar
              </button>
              <button
                type="button"
                onClick={() => setShowManual(false)}
                className="rounded p-1 text-[#94a3b8] hover:text-white"
                aria-label="Fechar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <textarea
              value={geteventText}
              onChange={(e) => setGeteventText(e.target.value)}
              placeholder="getevent-live.txt"
              rows={3}
              className="w-full rounded border border-[#263549] bg-[#0b1018] p-2.5 font-mono text-xs text-[#cbd5e1] focus:border-[#38bdf8] focus:outline-none"
            />
            <textarea
              value={logcatText}
              onChange={(e) => setLogcatText(e.target.value)}
              placeholder="logcat-live.txt"
              rows={3}
              className="w-full rounded border border-[#263549] bg-[#0b1018] p-2.5 font-mono text-xs text-[#cbd5e1] focus:border-[#38bdf8] focus:outline-none"
            />
            <textarea
              value={focusText}
              onChange={(e) => setFocusText(e.target.value)}
              placeholder="focus-live.txt"
              rows={3}
              className="w-full rounded border border-[#263549] bg-[#0b1018] p-2.5 font-mono text-xs text-[#cbd5e1] focus:border-[#38bdf8] focus:outline-none"
            />
            <textarea
              value={probeText}
              onChange={(e) => setProbeText(e.target.value)}
              placeholder="probe-internal.jsonl"
              rows={3}
              className="w-full rounded border border-[#263549] bg-[#0b1018] p-2.5 font-mono text-xs text-[#cbd5e1] focus:border-[#38bdf8] focus:outline-none"
            />
          </div>
        </form>
      )}

      {/* Empty / Loading / Populated */}
      {loading && !analysis ? (
        <div className="space-y-3">
          <div className="h-24 animate-pulse rounded-lg border border-[#1e293b] bg-[#111926]" />
          <div className="h-64 animate-pulse rounded-lg border border-[#1e293b] bg-[#111926]" />
        </div>
      ) : !analysis ? (
        <div className="rounded-lg border border-dashed border-[#263549] bg-[#0f1722] px-6 py-12 text-center">
          <div className="text-sm font-medium text-[#e2e8f0]">Nenhuma sessão carregada</div>
          <p className="mt-1 text-xs text-[#94a3b8]">
            Importe um arquivo <code className="text-[#38bdf8]">HOME_*.zip</code> ou carregue a sessão de exemplo.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Session Meta + Downloads */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1e293b] pb-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-white">{analysis.sessionName}</h2>
                {analysis.isSample && (
                  <span className="text-xs font-medium text-[#fbbf24]">· Exemplo demonstrativo</span>
                )}
              </div>
              <div className="mt-0.5 text-xs text-[#94a3b8]">
                {analysis.permissionsStatus} · {analysis.discoveredFiles.length} arquivo(s)
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => downloadTextFile('RELATORIO.txt', analysis.artifacts.relatorioTxt)}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#263549] bg-[#16202e] px-3 py-1.5 text-xs font-medium text-[#e2e8f0] hover:bg-[#1e2b3d]"
              >
                <Download className="h-3.5 w-3.5" /> RELATORIO.txt
              </button>
              {analysis.artifacts.probeEventsCsv && (
                <button
                  type="button"
                  onClick={() => downloadTextFile('probe-events.csv', analysis.artifacts.probeEventsCsv, 'text/csv;charset=utf-8')}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#263549] bg-[#16202e] px-3 py-1.5 text-xs font-medium text-[#e2e8f0] hover:bg-[#1e2b3d]"
                >
                  <Download className="h-3.5 w-3.5" /> probe-events.csv
                </button>
              )}
              <button
                type="button"
                onClick={exportTimelineCsv}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#263549] bg-[#16202e] px-3 py-1.5 text-xs font-medium text-[#e2e8f0] hover:bg-[#1e2b3d]"
              >
                <Download className="h-3.5 w-3.5" /> Timeline CSV
              </button>
            </div>
          </div>

          {/* 3 Diagnostic Highlights */}
          <div className="grid gap-3 md:grid-cols-3">
            <div className="rounded-lg border border-[#1e293b] bg-[#111926] p-4">
              <div className="text-xs text-[#94a3b8]">Launcher Amazon</div>
              <div
                className={`mt-1 text-sm font-semibold ${
                  analysis.diagnostics.amazonFlashDetected ? 'text-[#f59e0b]' : 'text-[#4ade80]'
                }`}
              >
                {analysis.diagnostics.amazonFlashDetected
                  ? `Detectado (${analysis.diagnostics.amazonOccurrences.length} registro(s))`
                  : 'Não detectado'}
              </div>
              <div className="mt-1 truncate font-mono text-[11px] text-[#64748b]">
                {analysis.diagnostics.amazonOccurrences[0] || 'Sem ocorrência em logcat, focus-live ou Sonda'}
              </div>
            </div>

            <div className="rounded-lg border border-[#1e293b] bg-[#111926] p-4">
              <div className="text-xs text-[#94a3b8]">Latência HOME → Projectivy</div>
              <div className="mt-1 font-mono text-sm font-semibold text-[#38bdf8] tabular-nums">
                {analysis.diagnostics.measuredLatenciesMs.length > 0
                  ? analysis.diagnostics.measuredLatenciesMs.map((l) => `${l.deltaMs} ms`).join(' · ')
                  : 'Sem par HOME / Displayed'}
              </div>
              <div className="mt-1 truncate font-mono text-[11px] text-[#64748b]">
                {analysis.diagnostics.measuredLatenciesMs[0]
                  ? `${analysis.diagnostics.measuredLatenciesMs[0].from} → ${analysis.diagnostics.measuredLatenciesMs[0].to}`
                  : 'Necessário getevent/InputDispatcher + Displayed'}
              </div>
            </div>

            <div className="rounded-lg border border-[#1e293b] bg-[#111926] p-4">
              <div className="text-xs text-[#94a3b8]">Alinhamento de relógio</div>
              <div className="mt-1 font-mono text-sm font-semibold text-white tabular-nums">
                {analysis.diagnostics.clockOffsetMs !== null
                  ? `Offset ${analysis.diagnostics.clockOffsetMs} ms`
                  : 'Sem clock-sync.jsonl'}
              </div>
              <div className="mt-1 truncate font-mono text-[11px] text-[#64748b] tabular-nums">
                {analysis.diagnostics.clockDriftMs !== null
                  ? `Drift na sessão: ${analysis.diagnostics.clockDriftMs} ms`
                  : analysis.diagnostics.keylayoutHints[0] || 'Base monotônica'}
              </div>
            </div>
          </div>

          {/* Inline Memory Chart + Compact Counts Strip */}
          <div className="grid gap-4 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <MemoryChart analysis={analysis} />
            </div>
            <div className="grid grid-cols-3 gap-2.5 lg:col-span-5">
              {[
                { label: 'EV_KEY HOME', val: analysis.decodedHomeCount },
                { label: 'focus-live', val: analysis.focusSamplesCount },
                { label: 'ProjectivyBridge', val: analysis.bridgeLinesCount },
                { label: 'logcat', val: analysis.logLinesCount },
                { label: 'UsageStats', val: analysis.probeUsageCount },
                { label: 'Acessibilidade', val: analysis.probeAccessibilityCount },
              ].map((m) => (
                <div key={m.label} className="rounded-lg border border-[#1e293b] bg-[#111926] p-3">
                  <div className="text-[11px] text-[#94a3b8]">{m.label}</div>
                  <div className="mt-1 font-mono text-lg font-semibold text-white tabular-nums">{m.val}</div>
                </div>
              ))}
            </div>
          </div>

          {/* View Tabs */}
          <div className="flex flex-wrap gap-1 border-b border-[#1e293b]">
            {[
              { id: 'relatorio', label: 'Relatório' },
              { id: 'timeline', label: `Linha do Tempo (${analysis.timeline.length})` },
              { id: 'decode', label: `EV_KEY (${analysis.decodedHomeCount})` },
              { id: 'focus', label: `Foco (${analysis.focusSamplesCount})` },
              { id: 'bridge', label: `Bridge (${analysis.bridgeLinesCount})` },
              { id: 'probe', label: `Sonda (${analysis.probeRowsCount})` },
              { id: 'logcat', label: `logcat (${analysis.logLinesCount})` },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveView(t.id as typeof activeView)}
                className={`border-b-2 px-3.5 py-2 text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                  activeView === t.id
                    ? 'border-[#38bdf8] text-[#38bdf8]'
                    : 'border-transparent text-[#94a3b8] hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {activeView === 'relatorio' && (
            <div className="grid gap-4 lg:grid-cols-2">
              <pre className="overflow-x-auto rounded-lg border border-[#1e293b] bg-[#080d14] p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap text-[#cbd5e1]">
                {analysis.artifacts.relatorioTxt}
              </pre>
              <pre className="overflow-x-auto rounded-lg border border-[#1e293b] bg-[#080d14] p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap text-[#cbd5e1]">
                {analysis.artifacts.sondaResumoTxt || 'Sem registros de probe-internal.jsonl nesta sessão.'}
              </pre>
            </div>
          )}

          {activeView === 'timeline' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap gap-1 rounded-md bg-[#111926] p-1 border border-[#1e293b]">
                  {(['all', 'getevent', 'focus', 'bridge', 'logcat', 'probe', 'marker', 'sync'] as const).map((src) => (
                    <button
                      key={src}
                      type="button"
                      onClick={() => setSourceFilter(src)}
                      className={`rounded px-2.5 py-1 text-xs font-medium transition whitespace-nowrap shrink-0 ${
                        sourceFilter === src ? 'bg-[#38bdf8] text-[#081018]' : 'text-[#94a3b8] hover:text-white'
                      }`}
                    >
                      {src === 'all' ? 'Todos' : src}
                    </button>
                  ))}
                </div>
                <div className="relative min-w-[220px]">
                  <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-[#64748b]" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filtrar linha do tempo..."
                    className="w-full rounded-md border border-[#1e293b] bg-[#0b1018] py-1.5 pr-3 pl-8 text-xs text-white focus:border-[#38bdf8] focus:outline-none"
                  />
                </div>
              </div>

              <div className="max-h-[420px] divide-y divide-[#16202e] overflow-y-auto rounded-lg border border-[#1e293b] bg-[#080d14]">
                {filteredTimeline.length === 0 ? (
                  <div className="p-4 text-xs text-[#94a3b8]">Nenhum evento correspondente ao filtro.</div>
                ) : (
                  filteredTimeline.map((item) => (
                    <div
                      key={item.id}
                      className="flex flex-col gap-1 px-4 py-2 text-xs hover:bg-[#111926] sm:flex-row sm:items-center sm:gap-4"
                    >
                      <span className="w-28 shrink-0 font-mono text-[#38bdf8] tabular-nums">{item.displayTime}</span>
                      <span className="w-20 shrink-0 font-mono text-[11px] font-semibold uppercase text-[#fbbf24]">
                        {item.source}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-[#e2e8f0] break-words">{item.summary}</div>
                        {item.detail && <div className="truncate font-mono text-[11px] text-[#64748b]">{item.detail}</div>}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {activeView === 'decode' && (
            <div className="overflow-x-auto rounded-lg border border-[#1e293b] bg-[#080d14]">
              {analysis.decodedHome.length === 0 ? (
                <div className="p-4 text-xs text-[#94a3b8]">{analysis.homeFinding}</div>
              ) : (
                <table className="w-full text-left font-mono text-xs">
                  <thead className="border-b border-[#1e293b] bg-[#111926] text-[#94a3b8]">
                    <tr>
                      <th className="px-3.5 py-2.5">Timestamp</th>
                      <th className="px-3.5 py-2.5">Código</th>
                      <th className="px-3.5 py-2.5">Ação</th>
                      <th className="px-3.5 py-2.5">Linha</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#16202e]">
                    {analysis.decodedHome.map((ev, i) => (
                      <tr key={i} className="hover:bg-[#111926]">
                        <td className="px-3.5 py-2 text-[#38bdf8] tabular-nums">{ev.timestamp}</td>
                        <td className="px-3.5 py-2 text-white">{ev.code}</td>
                        <td className="px-3.5 py-2 font-semibold text-[#4ade80]">{ev.action}</td>
                        <td className="px-3.5 py-2 text-[#94a3b8]">{ev.raw}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {activeView === 'focus' && (
            <div className="overflow-x-auto rounded-lg border border-[#1e293b] bg-[#080d14]">
              {analysis.focusSamples.length === 0 ? (
                <div className="p-4 text-xs text-[#94a3b8]">Sem amostras de focus-live.txt nesta sessão.</div>
              ) : (
                <table className="w-full text-left font-mono text-xs">
                  <thead className="border-b border-[#1e293b] bg-[#111926] text-[#94a3b8]">
                    <tr>
                      <th className="px-3.5 py-2.5">Uptime</th>
                      <th className="px-3.5 py-2.5">Janela em foco</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#16202e]">
                    {analysis.focusSamples.map((f, i) => (
                      <tr key={i} className={/amazon/i.test(f.raw) ? 'bg-[#2a1710] text-[#fdba74]' : 'text-[#cbd5e1]'}>
                        <td className="px-3.5 py-2 text-[#38bdf8] tabular-nums">{f.displayTime}</td>
                        <td className="px-3.5 py-2">{f.currentFocus || f.focusedApp || f.raw}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {activeView === 'bridge' && (
            <pre className="max-h-96 overflow-auto rounded-lg border border-[#1e293b] bg-[#080d14] p-4 font-mono text-xs text-[#cbd5e1]">
              {analysis.artifacts.bridgeEventsExtractTxt ||
                'Nenhuma linha de Guard / RamGuardian / HomeLaunchPolicy / ProjectivyBridge no logcat.'}
            </pre>
          )}

          {activeView === 'probe' && (
            <div className="max-h-96 overflow-auto rounded-lg border border-[#1e293b] bg-[#080d14]">
              {analysis.probeRows.length === 0 ? (
                <div className="p-4 text-xs text-[#94a3b8]">Sem dados de probe-internal.jsonl nesta sessão.</div>
              ) : (
                <table className="w-full text-left font-mono text-xs">
                  <thead className="border-b border-[#1e293b] bg-[#111926] text-[#94a3b8]">
                    <tr>
                      <th className="px-3.5 py-2.5">wall_time_ms</th>
                      <th className="px-3.5 py-2.5">uptime_ms</th>
                      <th className="px-3.5 py-2.5">type</th>
                      <th className="px-3.5 py-2.5">package / processos</th>
                      <th className="px-3.5 py-2.5 text-right">RAM livre</th>
                      <th className="px-3.5 py-2.5 text-right">PSS</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#16202e]">
                    {analysis.probeRows.map((row, idx) => (
                      <tr key={idx} className="text-[#cbd5e1] hover:bg-[#111926]">
                        <td className="px-3.5 py-2 text-[#38bdf8] tabular-nums">{row.wall_time_ms}</td>
                        <td className="px-3.5 py-2 text-[#94a3b8] tabular-nums">
                          {row.uptime_ms ?? row.device_uptime_ms ?? '-'}
                        </td>
                        <td className="px-3.5 py-2 font-semibold text-white">{row.type}</td>
                        <td className="px-3.5 py-2">
                          {row.package_name ||
                            row.class_name ||
                            (row.watched_processes?.map((p) => `${p.process}(${p.importance})`).join(', ') ?? '-')}
                        </td>
                        <td className="px-3.5 py-2 text-right tabular-nums">
                          {row.avail_mem_bytes ? `${(row.avail_mem_bytes / (1024 * 1024)).toFixed(1)} MB` : '-'}
                        </td>
                        <td className="px-3.5 py-2 text-right tabular-nums">
                          {row.probe_pss_kb !== undefined ? `${row.probe_pss_kb} KB` : '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {activeView === 'logcat' && (
            <pre className="max-h-96 overflow-auto rounded-lg border border-[#1e293b] bg-[#080d14] p-4 font-mono text-xs text-[#cbd5e1]">
              {analysis.artifacts.focusEventsExtractTxt || 'Nenhuma linha relevante em logcat-live.txt.'}
            </pre>
          )}
        </div>
      )}
    </div>
  );
};
