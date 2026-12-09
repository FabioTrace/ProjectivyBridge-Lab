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
  { id: 1, title: '1. Abra um aplicativo comum e pressione HOME uma vez.', reps: [false, false, false], notes: '', permissionMode: 'baseline' },
  { id: 2, title: '2. Abra o mesmo aplicativo e pressione HOME duas vezes rapidamente.', reps: [false, false, false], notes: '', permissionMode: 'baseline' },
  { id: 3, title: '3. Deixe o Projectivy em primeiro plano e pressione HOME novamente.', reps: [false, false, false], notes: '', permissionMode: 'baseline' },
  { id: 4, title: '4. Coloque o Fire TV em repouso, acorde-o e pressione HOME.', reps: [false, false, false], notes: '', permissionMode: 'baseline' },
  { id: 5, title: '5. Pressione HOME enquanto outro aplicativo está abrindo ou fechando.', reps: [false, false, false], notes: '', permissionMode: 'baseline' },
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
      // Ignore storage error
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
      const data: DocEntry[] = await resp.json();
      setDocs(data);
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
      {/* Interactive Scenario Checklist */}
      <div className="space-y-4 lg:col-span-5">
        <div className="rounded border border-[#2a384d] bg-[#192331] p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold tracking-wider text-white uppercase">
              Checklist de Cenários (3 repetições)
            </h2>
            <button
              type="button"
              onClick={() => setScenarios(DEFAULT_SCENARIOS)}
              className="text-xs text-[#8da2bc] hover:text-white"
            >
              Resetar checklist
            </button>
          </div>
          <p className="mt-1 text-xs text-[#aebed2]">
            Não misture permissões na mesma sessão: registre linha de base, depois Usage Stats e depois Acessibilidade separadamente.
          </p>

          <div className="mt-4 space-y-3">
            {scenarios.map((sc) => (
              <div key={sc.id} className="rounded border border-[#2a384d] bg-[#121822] p-3">
                <div className="text-xs font-semibold text-white">{sc.title}</div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    {([0, 1, 2] as const).map((idx) => (
                      <label key={idx} className="flex cursor-pointer items-center gap-1.5 text-xs text-[#ceddee]">
                        <input
                          type="checkbox"
                          checked={sc.reps[idx]}
                          onChange={() => toggleRep(sc.id, idx)}
                          className="accent-[#1f8263]"
                        />
                        Rep {idx + 1}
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
                    className="rounded border border-[#32435b] bg-[#192331] px-2 py-1 text-[11px] text-[#ceddee]"
                  >
                    <option value="baseline">Linha de base</option>
                    <option value="usage_stats">Usage Stats ativo</option>
                    <option value="accessibility">Acessibilidade ativa</option>
                  </select>
                </div>
                <input
                  type="text"
                  value={sc.notes}
                  onChange={(e) => updateField(sc.id, { notes: e.target.value })}
                  placeholder="Anotação observada na TV (tela intermediária, atraso, etc.)"
                  className="mt-2 w-full rounded border border-[#2a384d] bg-[#0b1018] px-2.5 py-1.5 text-xs text-[#ceddee] focus:border-[#69bfff] focus:outline-none"
                />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Repository Docs Viewer */}
      <div className="rounded border border-[#2a384d] bg-[#192331] p-4 lg:col-span-7">
        <div className="mb-3 flex flex-wrap gap-1.5">
          {docs.map((doc) => (
            <button
              key={doc.id}
              type="button"
              onClick={() => setSelectedDocId(doc.id)}
              className={`rounded px-3 py-1.5 text-xs font-medium ${
                selectedDocId === doc.id
                  ? 'bg-[#69bfff] font-semibold text-[#0b1018]'
                  : 'border border-[#32435b] bg-[#121822] text-[#aebed2] hover:text-white'
              }`}
            >
              {doc.title}
            </button>
          ))}
        </div>

        <div className="mb-2 font-mono text-[11px] text-[#8da2bc]">{activeDoc?.path}</div>
        <pre className="h-[520px] overflow-auto whitespace-pre-wrap rounded border border-[#2a384d] bg-[#0b1018] p-4 font-sans text-xs leading-relaxed text-[#ceddee]">
          {activeDoc?.content || 'Carregando documentação...'}
        </pre>
      </div>
    </div>
  );
};
