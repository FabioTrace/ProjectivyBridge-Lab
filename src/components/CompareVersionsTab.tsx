import React, { useEffect, useState } from 'react';
import { Download, Search } from 'lucide-react';
import type { CompareDiffResponse, CompareFileEntry, CompareResponse } from '../types.ts';

function downloadText(filename: string, content: string) {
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

export const CompareVersionsTab: React.FC = () => {
  const [data, setData] = useState<CompareResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<'changed' | 'priority' | 'all'>('changed');
  const [query, setQuery] = useState('');
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [diffData, setDiffData] = useState<CompareDiffResponse | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const resp = await fetch('/api/compare');
        const json = await resp.json();
        if (!resp.ok) throw new Error(json.error || 'Erro ao comparar ZIPs.');
        setData(json);
        const firstChanged =
          (json.files as CompareFileEntry[]).find((f) => f.status !== 'IGUAL' && f.isPriorityJava) ||
          (json.files as CompareFileEntry[]).find((f) => f.status !== 'IGUAL');
        if (firstChanged) setSelectedFile(firstChanged.relPath);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erro desconhecido.');
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, []);

  useEffect(() => {
    if (!selectedFile) return;
    const loadDiff = async () => {
      setDiffLoading(true);
      try {
        const resp = await fetch(`/api/compare/diff?path=${encodeURIComponent(selectedFile)}`);
        const json = await resp.json();
        if (resp.ok) setDiffData(json);
      } finally {
        setDiffLoading(false);
      }
    };
    void loadDiff();
  }, [selectedFile]);

  if (loading) {
    return <div className="h-64 animate-pulse rounded-lg border border-[#1e293b] bg-[#111926]" />;
  }

  if (error || !data) {
    return (
      <div className="rounded-lg border border-[#7f1d1d] bg-[#2a1515] p-5 text-sm text-[#fca5a5]">
        {error || 'Não foi possível carregar as referências.'}
      </div>
    );
  }

  const q = query.trim().toLowerCase();
  const visibleFiles = data.files.filter((f) => {
    if (filterMode === 'priority' && !f.isPriorityJava) return false;
    if (filterMode === 'changed' && f.status === 'IGUAL') return false;
    if (q && !f.relPath.toLowerCase().includes(q)) return false;
    return true;
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#1e293b] bg-[#111926] px-5 py-4">
        <div>
          <h2 className="text-sm font-semibold text-white">
            {data.baseA} × {data.baseB}
          </h2>
          <div className="mt-0.5 text-xs text-[#94a3b8] tabular-nums">
            {data.countA} arquivos em 2.8.2 · {data.countB} em 2.9.0 · {data.changedCount} diferenças SHA-256
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => downloadText('COMPARACAO.txt', data.summaryText)}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#263549] bg-[#16202e] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1e2b3d]"
          >
            <Download className="h-3.5 w-3.5" /> COMPARACAO.txt
          </button>
          {diffData && (
            <button
              type="button"
              onClick={() => downloadText(`${diffData.relPath.replace(/\//g, '_')}.diff.txt`, diffData.patch)}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#263549] bg-[#16202e] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1e2b3d]"
            >
              <Download className="h-3.5 w-3.5" /> .diff.txt
            </button>
          )}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-12">
        <div className="rounded-lg border border-[#1e293b] bg-[#111926] p-3 lg:col-span-4 space-y-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-[#64748b]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar arquivo..."
              className="w-full rounded-md border border-[#263549] bg-[#080d14] py-1.5 pr-3 pl-8 text-xs text-white focus:border-[#38bdf8] focus:outline-none"
            />
          </div>

          <div className="flex gap-1 rounded-md bg-[#080d14] p-1 border border-[#1e293b]">
            {[
              { id: 'changed', label: `Diferentes (${data.changedCount})` },
              { id: 'priority', label: 'Java core' },
              { id: 'all', label: `Todos (${data.files.length})` },
            ].map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => setFilterMode(btn.id as typeof filterMode)}
                className={`flex-1 rounded px-2 py-1 text-[11px] font-medium transition whitespace-nowrap shrink-0 ${
                  filterMode === btn.id ? 'bg-[#38bdf8] text-[#081018]' : 'text-[#94a3b8] hover:text-white'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>

          <div className="max-h-[520px] space-y-0.5 overflow-y-auto pr-1">
            {visibleFiles.map((file) => {
              const badgeColor =
                file.status === 'ADICIONADO'
                  ? 'text-[#4ade80]'
                  : file.status === 'REMOVIDO'
                    ? 'text-[#f87171]'
                    : file.status === 'ALTERADO'
                      ? 'text-[#fbbf24]'
                      : 'text-[#64748b]';
              return (
                <button
                  key={file.relPath}
                  type="button"
                  onClick={() => setSelectedFile(file.relPath)}
                  className={`flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs transition ${
                    selectedFile === file.relPath ? 'bg-[#1e2b3d] text-white' : 'text-[#cbd5e1] hover:bg-[#16202e]'
                  }`}
                >
                  <span className="truncate font-mono">{file.relPath}</span>
                  <span className={`ml-2 shrink-0 font-mono text-[10px] font-semibold ${badgeColor}`}>
                    {file.status}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="rounded-lg border border-[#1e293b] bg-[#080d14] p-3 lg:col-span-8">
          {diffLoading || !diffData ? (
            <div className="p-4 text-xs text-[#94a3b8]">Carregando diff...</div>
          ) : (
            <div>
              <div className="mb-2 flex items-center justify-between border-b border-[#1e293b] pb-2">
                <span className="font-mono text-xs font-semibold text-[#38bdf8]">{diffData.relPath}</span>
                <span className="font-mono text-xs text-[#94a3b8]">{diffData.status}</span>
              </div>
              <div className="max-h-[540px] overflow-auto font-mono text-xs leading-5">
                {diffData.patch.split('\n').map((line, i) => {
                  let cls = 'text-[#cbd5e1]';
                  if (line.startsWith('+') && !line.startsWith('+++')) cls = 'bg-[#122b1f] text-[#86efac]';
                  else if (line.startsWith('-') && !line.startsWith('---')) cls = 'bg-[#2d1619] text-[#fca5a5]';
                  else if (line.startsWith('@@')) cls = 'text-[#38bdf8]';
                  return (
                    <div key={i} className={`flex whitespace-pre ${cls}`}>
                      <span className="w-10 shrink-0 select-none pr-2 text-right text-[#475569] tabular-nums">
                        {i + 1}
                      </span>
                      <span className="flex-1 pr-2">{line || ' '}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
