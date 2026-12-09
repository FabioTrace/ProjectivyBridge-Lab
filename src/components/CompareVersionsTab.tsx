import React, { useEffect, useState } from 'react';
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
        const firstChanged = (json.files as CompareFileEntry[]).find(
          (f) => f.status !== 'IGUAL' && f.isPriorityJava
        ) || (json.files as CompareFileEntry[]).find((f) => f.status !== 'IGUAL');
        if (firstChanged) {
          setSelectedFile(firstChanged.relPath);
        }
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
    return (
      <div className="rounded border border-[#2a384d] bg-[#192331] p-6 text-sm text-[#aebed2]">
        Calculando hashes SHA-256 de ProjectivyBridge-2.8.2-revisado.zip vs ProjectivyBridge-2.9.0.zip...
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded border border-[#7f1d1d] bg-[#2a1515] p-6 text-sm text-[#fca5a5]">
        {error || 'Não foi possível carregar os arquivos de referência.'}
      </div>
    );
  }

  const visibleFiles = data.files.filter((f) => {
    if (filterMode === 'priority') return f.isPriorityJava;
    if (filterMode === 'changed') return f.status !== 'IGUAL';
    return true;
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-[#2a384d] bg-[#1c2635] p-4">
        <div>
          <h2 className="text-base font-bold text-white">COMPARAÇÃO ESTÁTICA DAS REFERÊNCIAS</h2>
          <p className="mt-1 text-xs text-[#aebed2]">
            {data.baseA} ({data.countA} arquivos) vs {data.baseB} ({data.countB} arquivos) •{' '}
            <span className="font-semibold text-[#69bfff]">{data.changedCount} diferenças SHA-256</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => downloadText('COMPARACAO.txt', data.summaryText)}
            className="rounded bg-[#2f445c] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#3a5472]"
          >
            Baixar COMPARACAO.txt
          </button>
          {diffData && (
            <button
              type="button"
              onClick={() => downloadText(`${diffData.relPath.replace(/\//g, '_')}.diff.txt`, diffData.patch)}
              className="rounded border border-[#3a4d68] bg-[#243245] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#2f4159]"
            >
              Baixar .diff.txt
            </button>
          )}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-12">
        {/* File List */}
        <div className="rounded border border-[#2a384d] bg-[#192331] p-3 lg:col-span-4">
          <div className="mb-3 flex gap-1.5">
            {[
              { id: 'changed', label: `Diferentes (${data.changedCount})` },
              { id: 'priority', label: 'Java Prioritários' },
              { id: 'all', label: `Todos (${data.files.length})` },
            ].map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => setFilterMode(btn.id as typeof filterMode)}
                className={`rounded px-2.5 py-1 text-xs font-medium ${
                  filterMode === btn.id
                    ? 'bg-[#69bfff] text-[#0b1018]'
                    : 'border border-[#32435b] bg-[#121822] text-[#aebed2]'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>

          <div className="max-h-[520px] space-y-1 overflow-y-auto pr-1">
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
                    selectedFile === file.relPath
                      ? 'bg-[#2a3b52] text-white'
                      : 'text-[#ceddee] hover:bg-[#222f42]'
                  }`}
                >
                  <span className="truncate font-mono">{file.relPath}</span>
                  <span className={`ml-2 shrink-0 font-mono text-[10px] font-bold ${badgeColor}`}>
                    {file.status}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Unified Diff Viewer */}
        <div className="rounded border border-[#2a384d] bg-[#0b1018] p-3 lg:col-span-8">
          {diffLoading || !diffData ? (
            <div className="p-4 text-xs text-[#8da2bc]">Carregando diff...</div>
          ) : (
            <div>
              <div className="mb-2 flex items-center justify-between border-b border-[#1e293b] pb-2">
                <span className="font-mono text-xs font-semibold text-[#69bfff]">{diffData.relPath}</span>
                <span className="font-mono text-xs text-[#aebed2]">{diffData.status}</span>
              </div>
              <div className="max-h-[500px] overflow-auto font-mono text-xs leading-5">
                {diffData.patch.split('\n').map((line, i) => {
                  let cls = 'text-[#ceddee]';
                  if (line.startsWith('+') && !line.startsWith('+++')) cls = 'bg-[#122b1f] text-[#86efac]';
                  else if (line.startsWith('-') && !line.startsWith('---')) cls = 'bg-[#2d1619] text-[#fca5a5]';
                  else if (line.startsWith('@@')) cls = 'text-[#69bfff]';
                  return (
                    <div key={i} className={`whitespace-pre px-2 ${cls}`}>
                      {line || ' '}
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
