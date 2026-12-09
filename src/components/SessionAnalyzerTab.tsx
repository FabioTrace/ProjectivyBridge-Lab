import React, { useState } from 'react';
import type { SessionAnalysisResult } from '../types.ts';

interface SessionAnalyzerTabProps {
  analysis: SessionAnalysisResult | null;
  onAnalysisChange: (result: SessionAnalysisResult) => void;
}

function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export const SessionAnalyzerTab: React.FC<SessionAnalyzerTabProps> = ({
  analysis,
  onAnalysisChange,
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [geteventText, setGeteventText] = useState('');
  const [logcatText, setLogcatText] = useState('');
  const [probeText, setProbeText] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'getevent' | 'logcat' | 'probe' | 'marker' | 'sync'>('all');
  const [activeView, setActiveView] = useState<'relatorio' | 'timeline' | 'decode' | 'probe' | 'logcat'>('relatorio');

  const loadSample = async () => {
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch('/api/sample-session');
      if (!resp.ok) throw new Error('Falha ao carregar sessão de exemplo.');
      const data: SessionAnalysisResult = await resp.json();
      onAnalysisChange(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro desconhecido.');
    } finally {
      setLoading(false);
    }
  };

  const handleZipUpload = async (file: File) => {
    setLoading(true);
    setError(null);
    try {
      const buffer = await file.arrayBuffer();
      let binary = '';
      const bytes = new Uint8Array(buffer);
      const chunkSize = 0x8000;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
      }
      const zipBase64 = btoa(binary);
      const resp = await fetch('/api/analyze-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionName: file.name,
          zipBase64,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Erro ao analisar arquivo ZIP.');
      onAnalysisChange(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao ler arquivo ZIP.');
    } finally {
      setLoading(false);
    }
  };

  const handleRawAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch('/api/analyze-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionName: 'Entrada manual de logs',
          getevent: geteventText,
          logcat: logcatText,
          probeJsonl: probeText,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Falha ao analisar logs.');
      onAnalysisChange(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao analisar logs.');
    } finally {
      setLoading(false);
    }
  };

  const filteredTimeline =
    analysis?.timeline.filter((item) => sourceFilter === 'all' || item.source === sourceFilter) ?? [];

  return (
    <div className="space-y-5">
      {/* Import Panel */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded border border-[#2a384d] bg-[#192331] p-4">
          <h2 className="text-sm font-bold tracking-wider text-white uppercase">
            Importar ZIP da Sessão (HOME_*.zip)
          </h2>
          <p className="mt-1 text-xs text-[#aebed2]">
            Selecione o arquivo <code className="text-[#69bfff]">HOME_*.zip</code> gerado pelo aplicativo Windows para decodificar{' '}
            <code>getevent-live.txt</code>, <code>logcat-live.txt</code>, <code>probe-internal.jsonl</code>,{' '}
            <code>clock-sync.jsonl</code> e <code>event-markers.jsonl</code>.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <label className="cursor-pointer rounded bg-[#1f6978] px-4 py-2 text-sm font-medium text-white hover:bg-[#257d8f]">
              Selecionar arquivo .zip
              <input
                type="file"
                accept=".zip"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleZipUpload(f);
                }}
              />
            </label>
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadSample()}
              className="rounded border border-[#3a4d68] bg-[#243245] px-4 py-2 text-sm font-medium text-[#e6ecf4] hover:bg-[#2f4159] disabled:opacity-50"
            >
              Carregar sessão de exemplo
            </button>
          </div>
          {error && <p className="mt-2 text-xs text-[#f87171]">{error}</p>}
        </div>

        <form onSubmit={handleRawAnalyze} className="rounded border border-[#2a384d] bg-[#192331] p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold tracking-wider text-white uppercase">Análise rápida de trechos</h2>
            <button
              type="submit"
              disabled={loading}
              className="rounded bg-[#1f8263] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#259974] disabled:opacity-50"
            >
              Decodificar logs
            </button>
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-3">
            <textarea
              value={geteventText}
              onChange={(e) => setGeteventText(e.target.value)}
              placeholder="Cole getevent-live.txt..."
              rows={3}
              className="w-full rounded border border-[#32435b] bg-[#0b1018] p-2 font-mono text-xs text-[#ceddee] focus:border-[#69bfff] focus:outline-none"
            />
            <textarea
              value={logcatText}
              onChange={(e) => setLogcatText(e.target.value)}
              placeholder="Cole logcat-live.txt..."
              rows={3}
              className="w-full rounded border border-[#32435b] bg-[#0b1018] p-2 font-mono text-xs text-[#ceddee] focus:border-[#69bfff] focus:outline-none"
            />
            <textarea
              value={probeText}
              onChange={(e) => setProbeText(e.target.value)}
              placeholder="Cole probe-internal.jsonl..."
              rows={3}
              className="w-full rounded border border-[#32435b] bg-[#0b1018] p-2 font-mono text-xs text-[#ceddee] focus:border-[#69bfff] focus:outline-none"
            />
          </div>
        </form>
      </div>

      {/* Results */}
      {!analysis ? (
        <div className="rounded border border-dashed border-[#32435b] bg-[#161f2c] p-8 text-center text-sm text-[#8da2bc]">
          Nenhuma sessão carregada ainda. Importe um arquivo <code>HOME_*.zip</code>, cole logs acima ou clique em{' '}
          <strong className="text-white">Carregar sessão de exemplo</strong>.
        </div>
      ) : (
        <div className="space-y-4">
          {analysis.isSample && (
            <div className="rounded border border-[#524321] bg-[#262013] px-4 py-2.5 text-xs text-[#fcd34d]">
              <strong>Sessão ilustrativa de demonstração:</strong> dados sintéticos estruturados conforme o formato de{' '}
              <code>ProbeService.java</code> e <code>ProjectivyBridge-Lab.ps1</code> para validar o decodificador.
            </div>
          )}

          {/* Summary Header + Metrics */}
          <div className="rounded border border-[#2a384d] bg-[#1c2635] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white">{analysis.sessionName}</h3>
                <p className="mt-0.5 text-xs text-[#aebed2]">{analysis.permissionsStatus}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => downloadTextFile('RELATORIO.txt', analysis.artifacts.relatorioTxt)}
                  className="rounded border border-[#3a4d68] bg-[#243245] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2f4159]"
                >
                  Baixar RELATORIO.txt
                </button>
                {analysis.artifacts.homeEventDecodeTxt && (
                  <button
                    type="button"
                    onClick={() => downloadTextFile('home-event-decode.txt', analysis.artifacts.homeEventDecodeTxt)}
                    className="rounded border border-[#3a4d68] bg-[#243245] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2f4159]"
                  >
                    Baixar home-event-decode.txt
                  </button>
                )}
                {analysis.artifacts.probeEventsCsv && (
                  <button
                    type="button"
                    onClick={() => downloadTextFile('probe-events.csv', analysis.artifacts.probeEventsCsv)}
                    className="rounded border border-[#3a4d68] bg-[#243245] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2f4159]"
                  >
                    Baixar probe-events.csv
                  </button>
                )}
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
              <div className="rounded bg-[#121822] p-3">
                <div className="text-xs text-[#8da2bc]">getevent HOME</div>
                <div className="mt-1 font-mono text-xl font-bold text-[#69bfff]">{analysis.getLinesCount}</div>
              </div>
              <div className="rounded bg-[#121822] p-3">
                <div className="text-xs text-[#8da2bc]">EV_KEY decodificados</div>
                <div className="mt-1 font-mono text-xl font-bold text-[#4ade80]">{analysis.decodedHomeCount}</div>
              </div>
              <div className="rounded bg-[#121822] p-3">
                <div className="text-xs text-[#8da2bc]">logcat relevantes</div>
                <div className="mt-1 font-mono text-xl font-bold text-[#e6ecf4]">{analysis.logLinesCount}</div>
              </div>
              <div className="rounded bg-[#121822] p-3">
                <div className="text-xs text-[#8da2bc]">Amostras memória Sonda</div>
                <div className="mt-1 font-mono text-xl font-bold text-[#fbbf24]">{analysis.probeMemoryCount}</div>
              </div>
              <div className="rounded bg-[#121822] p-3">
                <div className="text-xs text-[#8da2bc]">Usage / Acessibilidade</div>
                <div className="mt-1 font-mono text-xl font-bold text-[#c084fc]">
                  {analysis.probeUsageCount} / {analysis.probeAccessibilityCount}
                </div>
              </div>
            </div>
          </div>

          {/* Sub-tabs */}
          <div className="flex flex-wrap gap-1 border-b border-[#2a384d]">
            {[
              { id: 'relatorio', label: 'RELATORIO.txt' },
              { id: 'timeline', label: `Linha do Tempo (${analysis.timeline.length})` },
              { id: 'decode', label: `Eventos EV_KEY HOME (${analysis.decodedHomeCount})` },
              { id: 'probe', label: `Sonda APK (${analysis.probeRowsCount})` },
              { id: 'logcat', label: `Extrato logcat (${analysis.logLinesCount})` },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveView(t.id as typeof activeView)}
                className={`px-4 py-2 text-xs font-semibold transition ${
                  activeView === t.id
                    ? 'border-b-2 border-[#69bfff] text-[#69bfff]'
                    : 'text-[#8da2bc] hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {activeView === 'relatorio' && (
            <div className="grid gap-4 lg:grid-cols-2">
              <pre className="overflow-x-auto rounded border border-[#2a384d] bg-[#0b1018] p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap text-[#ceddee]">
                {analysis.artifacts.relatorioTxt}
              </pre>
              <pre className="overflow-x-auto rounded border border-[#2a384d] bg-[#0b1018] p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap text-[#ceddee]">
                {analysis.artifacts.sondaResumoTxt ||
                  'SONDA INTERNA — RESUMO\nNenhum registro de probe-internal.jsonl encontrado nesta sessão.'}
              </pre>
            </div>
          )}

          {activeView === 'timeline' && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                {(['all', 'getevent', 'logcat', 'probe', 'marker', 'sync'] as const).map((src) => (
                  <button
                    key={src}
                    type="button"
                    onClick={() => setSourceFilter(src)}
                    className={`rounded px-3 py-1 text-xs font-medium ${
                      sourceFilter === src
                        ? 'bg-[#69bfff] text-[#0b1018]'
                        : 'border border-[#32435b] bg-[#192331] text-[#aebed2]'
                    }`}
                  >
                    {src === 'all' ? 'Todas as fontes' : src}
                  </button>
                ))}
              </div>
              <div className="max-h-96 overflow-y-auto rounded border border-[#2a384d] bg-[#0b1018] divide-y divide-[#1e293b]">
                {filteredTimeline.length === 0 ? (
                  <div className="p-4 text-xs text-[#8da2bc]">Nenhum evento para o filtro selecionado.</div>
                ) : (
                  filteredTimeline.map((item) => (
                    <div key={item.id} className="flex flex-col gap-1 px-4 py-2.5 text-xs sm:flex-row sm:items-center sm:gap-4">
                      <span className="w-28 shrink-0 font-mono text-[#69bfff]">{item.displayTime}</span>
                      <span className="w-24 shrink-0 font-semibold uppercase text-[#fbbf24]">{item.source}</span>
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-white break-words">{item.summary}</div>
                        {item.detail && <div className="truncate font-mono text-[11px] text-[#8da2bc]">{item.detail}</div>}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {activeView === 'decode' && (
            <div className="overflow-x-auto rounded border border-[#2a384d] bg-[#0b1018]">
              {analysis.decodedHome.length === 0 ? (
                <div className="p-4 text-xs text-[#8da2bc]">{analysis.homeFinding}</div>
              ) : (
                <table className="w-full text-left font-mono text-xs">
                  <thead className="border-b border-[#2a384d] bg-[#192331] text-[#aebed2]">
                    <tr>
                      <th className="px-3 py-2">Timestamp</th>
                      <th className="px-3 py-2">Código</th>
                      <th className="px-3 py-2">Ação</th>
                      <th className="px-3 py-2">Linha bruta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1e293b]">
                    {analysis.decodedHome.map((ev, i) => (
                      <tr key={i} className="text-[#ceddee]">
                        <td className="px-3 py-2 text-[#69bfff]">{ev.timestamp}</td>
                        <td className="px-3 py-2">{ev.code}</td>
                        <td className="px-3 py-2 font-bold text-[#4ade80]">{ev.action}</td>
                        <td className="px-3 py-2 text-[#8da2bc]">{ev.raw}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {activeView === 'probe' && (
            <div className="max-h-96 overflow-auto rounded border border-[#2a384d] bg-[#0b1018]">
              {analysis.probeRows.length === 0 ? (
                <div className="p-4 text-xs text-[#8da2bc]">Sem dados de probe-internal.jsonl nesta sessão.</div>
              ) : (
                <table className="w-full text-left font-mono text-xs">
                  <thead className="border-b border-[#2a384d] bg-[#192331] text-[#aebed2]">
                    <tr>
                      <th className="px-3 py-2">wall_time_ms</th>
                      <th className="px-3 py-2">type</th>
                      <th className="px-3 py-2">package / info</th>
                      <th className="px-3 py-2">avail_mem_mb</th>
                      <th className="px-3 py-2">probe_pss_kb</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1e293b]">
                    {analysis.probeRows.map((row, idx) => (
                      <tr key={idx} className="text-[#ceddee]">
                        <td className="px-3 py-2 text-[#69bfff]">{row.wall_time_ms}</td>
                        <td className="px-3 py-2 font-semibold">{row.type}</td>
                        <td className="px-3 py-2">{row.package_name || row.class_name || '-'}</td>
                        <td className="px-3 py-2">
                          {row.avail_mem_bytes ? (row.avail_mem_bytes / (1024 * 1024)).toFixed(1) : '-'}
                        </td>
                        <td className="px-3 py-2">{row.probe_pss_kb ?? '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {activeView === 'logcat' && (
            <pre className="max-h-96 overflow-auto rounded border border-[#2a384d] bg-[#0b1018] p-4 font-mono text-xs text-[#ceddee]">
              {analysis.artifacts.focusEventsExtractTxt || 'Nenhuma linha relevante filtrada em logcat-live.txt.'}
            </pre>
          )}
        </div>
      )}
    </div>
  );
};
