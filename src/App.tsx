import React, { useEffect, useState } from 'react';
import { CaptureLabTab } from './components/CaptureLabTab.tsx';
import { SessionAnalyzerTab } from './components/SessionAnalyzerTab.tsx';
import { CompareVersionsTab } from './components/CompareVersionsTab.tsx';
import { SondaAndroidTab } from './components/SondaAndroidTab.tsx';
import { TestPlanDocsTab } from './components/TestPlanDocsTab.tsx';
import type { LabInfo, SessionAnalysisResult } from './types.ts';

type ActiveTab = 'capture' | 'analyzer' | 'compare' | 'sonda' | 'docs';

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('capture');
  const [labInfo, setLabInfo] = useState<LabInfo | null>(null);
  const [analysis, setAnalysis] = useState<SessionAnalysisResult | null>(null);

  useEffect(() => {
    const load = async () => {
      try {
        const resp = await fetch('/api/info');
        if (resp.ok) setLabInfo(await resp.json());
      } catch {
        // Ignore
      }
    };
    void load();
  }, []);

  const handleSessionAnalyzed = (result: SessionAnalysisResult) => {
    setAnalysis(result);
    setActiveTab('analyzer');
  };

  return (
    <div className="min-h-screen bg-[#121822] text-[#e6ecf4]">
      {/* Header matching ProjectivyBridge-Lab.ps1 */}
      <header className="border-b border-[#2a384d] bg-[#192331]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-4">
          <div>
            <h1 className="text-2xl font-bold tracking-wide text-white">PROJECTIVYBRIDGE LAB</h1>
            <p className="mt-0.5 text-sm text-[#aebed2]">
              Sonda Android + captura externa ADB • Linha do tempo • Diagnóstico passivo
            </p>
          </div>
          <div className="text-right">
            <span className="font-mono text-sm font-bold text-[#69bfff]">v{labInfo?.version ?? '0.2.7'}</span>
            <div className="mt-0.5 text-[11px] text-[#8da2bc]">
              {labInfo?.probePackage ?? 'com.projectivybridge.labprobe'}
            </div>
          </div>
        </div>

        {/* Navigation */}
        <nav className="mx-auto flex max-w-7xl flex-wrap gap-1 px-5">
          {[
            { id: 'capture', label: 'Laboratório & Captura' },
            { id: 'analyzer', label: 'Analisador de Sessão' },
            { id: 'compare', label: 'Comparação 2.8.2 vs 2.9.0' },
            { id: 'sonda', label: 'Sonda Android' },
            { id: 'docs', label: 'Roteiro & Documentação' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as ActiveTab)}
              className={`border-b-2 px-4 py-2.5 text-sm font-medium transition ${
                activeTab === tab.id
                  ? 'border-[#69bfff] text-[#69bfff]'
                  : 'border-transparent text-[#aebed2] hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-7xl px-5 py-6">
        {activeTab === 'capture' && (
          <CaptureLabTab
            labInfo={labInfo}
            onOpenCompare={() => setActiveTab('compare')}
            onOpenSonda={() => setActiveTab('sonda')}
            onSessionAnalyzed={handleSessionAnalyzed}
          />
        )}
        {activeTab === 'analyzer' && (
          <SessionAnalyzerTab analysis={analysis} onAnalysisChange={setAnalysis} />
        )}
        {activeTab === 'compare' && <CompareVersionsTab />}
        {activeTab === 'sonda' && <SondaAndroidTab labInfo={labInfo} />}
        {activeTab === 'docs' && <TestPlanDocsTab />}
      </main>
    </div>
  );
}

export default App;
