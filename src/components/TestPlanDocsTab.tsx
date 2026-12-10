import React, { useEffect, useState } from 'react';
import type { DocEntry } from '../types.ts';

interface ScenarioProgress {
  id: number;
  title: string;
  reps: [boolean, boolean, boolean];
  notes: string;
  permissionMode: 'baseline' | 'usage_stats' | 'accessibility';
}

const DEFAULT_SCENARIOS: ScenarioProgress[] = [
  { id: 1, title: '1. App comum aberto → HOME 1x', reps: [false, false, false], notes: '', permissionMode: 'baseline' },
  { id: 2, title: '2. App comum aberto → HOME 2x rápido', reps: [false, false, false], notes: '', permissionMode: 'baseline' },
  { id: 3, title: '3. Projectivy em foco → HOME novamente', reps: [false, false, false], notes: '', permissionMode: 'baseline' },
  { id: 4, title: '4. Repouso → acordar → HOME', reps: [false, false, false], notes: '', permissionMode: 'baseline' },
  { id: 5, title: '5. HOME durante abertura/fechamento de app', reps: [false, false, false], notes: '', permissionMode: 'baseline' },
];

const STORAGE_KEY = 'projectivybridge_lab_scenarios_v1';

export const TestPlanDocsTab: React.FC = () => {
  const [docs, setDocs] = useState<DocEntry[]>([]);
  const [selectedDocId, setSelectedDocId] = useState<string>('plano');
  const [scenarios, setScenarios] = useState<ScenarioProgress[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return JSON.parse(saved);
    } catch {
      // Ignore
    }
    return DEFAULT_SCENARIOS;
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(scenarios));
    } catch {
      // Ignore
    }
  }, [scenarios]);

  useEffect(() => {
    const load = async () => {
      const resp = await fetch('/api/docs');
      if (!resp.ok) return;
      setDocs(await resp.json());
    };
    void load();
  }, []);

  const toggleRep = (scenarioId: number, repIndex: 0 | 1 | 2) => {
    setScenarios((prev) =>
      prev.map((sc) => {
        if (sc.id !== scenarioId) return sc;
        const nextReps: [boolean, boolean, boolean] = [...sc.reps] as [boolean, boolean, boolean];
        nextReps[repIndex] = !nextReps[repIndex];
        return { ...sc, reps: nextReps };
      })
    );
  };

  const updateField = (scenarioId: number, patch: Partial<ScenarioProgress>) => {
    setScenarios((prev) => prev.map((sc) => (sc.id === scenarioId ? { ...sc, ...patch } : sc)));
  };

  const activeDoc = docs.find((d) => d.id === selectedDocId);

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <div className="space-y-3 lg:col-span-5">
        <div className="rounded-lg border border-[#1e293b] bg-[#111926] p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Cenários de teste (3 repetições)</h2>
            <button
              type="button"
              onClick={() => setScenarios(DEFAULT_SCENARIOS)}
              className="text-xs text-[#94a3b8] hover:text-white"
            >
              Resetar
            </button>
          </div>

          <div className="mt-3 space-y-2.5">
            {scenarios.map((sc) => (
              <div key={sc.id} className="rounded-md border border-[#1e293b] bg-[#0b1018] p-3">
                <div className="text-xs font-medium text-white">{sc.title}</div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    {([0, 1, 2] as const).map((idx) => (
                      <label key={idx} className="flex cursor-pointer items-center gap-1.5 text-xs text-[#cbd5e1] tabular-nums">
                        <input
                          type="checkbox"
                          checked={sc.reps[idx]}
                          onChange={() => toggleRep(sc.id, idx)}
                          className="accent-[#16a34a]"
                        />
                        #{idx + 1}
                      </label>
                    ))}
                  </div>
                  <select
                    value={sc.permissionMode}
                    onChange={(e) =>
                      updateField(sc.id, {
                        permissionMode: e.target.value as ScenarioProgress['permissionMode'],
                      })
                    }
                    className="rounded border border-[#263549] bg-[#111926] px-2 py-1 text-[11px] text-[#cbd5e1]"
                  >
                    <option value="baseline">Linha de base</option>
                    <option value="usage_stats">Usage Stats</option>
                    <option value="accessibility">Acessibilidade</option>
                  </select>
                </div>
                <input
                  type="text"
                  value={sc.notes}
                  onChange={(e) => updateField(sc.id, { notes: e.target.value })}
                  placeholder="Observação na TV..."
                  className="mt-2 w-full rounded border border-[#1e293b] bg-[#111926] px-2.5 py-1.5 text-xs text-[#cbd5e1] focus:border-[#38bdf8] focus:outline-none"
                />
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="rounded-lg border border-[#1e293b] bg-[#111926] p-4 lg:col-span-7">
        <div className="mb-3 flex flex-wrap gap-1.5">
          {docs.map((doc) => (
            <button
              key={doc.id}
              type="button"
              onClick={() => setSelectedDocId(doc.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition whitespace-nowrap shrink-0 ${
                selectedDocId === doc.id
                  ? 'bg-[#38bdf8] font-semibold text-[#081018]'
                  : 'border border-[#263549] bg-[#0b1018] text-[#94a3b8] hover:text-white'
              }`}
            >
              {doc.title.replace(/\s*\([^)]*\)/, '')}
            </button>
          ))}
        </div>
        <pre className="h-[520px] overflow-auto whitespace-pre-wrap rounded-lg border border-[#1e293b] bg-[#080d14] p-4 font-sans text-xs leading-relaxed text-[#cbd5e1]">
          {activeDoc?.content || 'Carregando...'}
        </pre>
      </div>
    </div>
  );
};
