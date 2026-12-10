import React, { useEffect, useState } from 'react';
import { Activity, BookOpen, GitCompare, Monitor, Radio, Upload } from 'lucide-react';
import { SessionAnalyzerTab } from './components/SessionAnalyzerTab.tsx';
import { CompareVersionsTab } from './components/CompareVersionsTab.tsx';
import { TestPlanDocsTab } from './components/TestPlanDocsTab.tsx';
import { VisualPreviewTab } from './components/VisualPreviewTab.tsx';
import { LiveCaptureTab } from './components/LiveCaptureTab.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import type { LabInfo, SessionAnalysisResult } from './types.ts';

type WorkspaceId = 'capture' | 'analyzer' | 'compare' | 'docs' | 'preview';

const WORKSPACES: Array<{ id: WorkspaceId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'capture', label: 'Captura ADB', icon: Radio },
  { id: 'analyzer', label: 'Analisador', icon: Activity },
  { id: 'compare', label: 'Comparar 2.8.2 × 2.9.0', icon: GitCompare },
  { id: 'docs', label: 'Roteiro e Docs', icon: BookOpen },
  { id: 'preview', label: 'Prévia Visual', icon: Monitor },
];

export function App() {
  const [workspace, setWorkspace] = useState<WorkspaceId>('capture');
  const [labInfo, setLabInfo] = useState<LabInfo | null>(null);
  const [analysis, setAnalysis] = useState<SessionAnalysisResult | null>(null);
  const [loadingSample, setLoadingSample] = useState(false);

  useEffect(() => {
    const load = async () => {
      try {
        const resp = await fetch('/api/info');
        if (resp.ok) setLabInfo(await resp.json());
      } catch {
        // Ignore when offline
      }
    };
    void load();
  }, []);

  const handleLoadSample = async () => {
    setLoadingSample(true);
    try {
      const resp = await fetch('/api/sample-session');
      if (resp.ok) {
        setAnalysis(await resp.json());
        setWorkspace('analyzer');
      }
    } finally {
      setLoadingSample(false);
    }
  };

  const handleUploadZip = async (file: File) => {
    setLoadingSample(true);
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
        body: JSON.stringify({ sessionName: file.name, zipBase64 }),
      });
      if (resp.ok) {
        setAnalysis(await resp.json());
        setWorkspace('analyzer');
      }
    } finally {
      setLoadingSample(false);
    }
  };

  const activeLabel = WORKSPACES.find((w) => w.id === workspace)?.label ?? 'Captura ADB';

  return (
    <div className="flex min-h-screen flex-col bg-[#0b1119] text-[#e2e8f0] lg:flex-row">
      {/* Sidebar Navigation */}
      <aside className="w-full shrink-0 border-b border-[#1e293b] bg-[#0f1722] lg:w-60 lg:border-r lg:border-b-0">
        <div className="flex items-center justify-between px-5 py-4 lg:block">
          <div className="flex items-center gap-2.5">
            <img src="/icon.svg" alt="" className="h-6 w-6 rounded" />
            <span className="text-base font-bold tracking-tight text-white whitespace-nowrap">
              ProjectivyBridge Lab
            </span>
          </div>
          <div className="text-xs text-[#64748b] tabular-nums lg:mt-1 lg:pl-8">
            v{labInfo?.version ?? '0.2.8'} · Fire TV
          </div>
        </div>

        <nav className="flex overflow-x-auto px-3 pb-3 lg:flex-col lg:space-y-1 lg:px-3 lg:py-2">
          {WORKSPACES.map((item) => {
            const Icon = item.icon;
            const active = workspace === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setWorkspace(item.id)}
                className={`flex items-center gap-2.5 rounded-md px-3 py-2 text-xs font-medium transition whitespace-nowrap shrink-0 ${
                  active ? 'bg-[#1a2636] text-[#38bdf8]' : 'text-[#94a3b8] hover:bg-[#141e2b] hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1e293b] bg-[#0f1722] px-6 py-3.5">
          <div className="text-sm font-medium text-[#94a3b8] whitespace-nowrap truncate">
            ProjectivyBridge Lab / <span className="text-white">{activeLabel}</span>
          </div>

          <div className="flex items-center gap-2.5">
            <PWAInstallButton />
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-md bg-[#0ea5e9] px-3.5 py-1.5 text-xs font-semibold text-[#081018] transition hover:bg-[#38bdf8] whitespace-nowrap shrink-0">
              <Upload className="h-3.5 w-3.5" />
              Importar ZIP
              <input
                type="file"
                accept=".zip"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleUploadZip(f);
                }}
              />
            </label>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 p-6">
          <div className={workspace === 'capture' ? '' : 'hidden'}>
            <LiveCaptureTab
              onSessionAnalyzed={(res) => {
                setAnalysis(res);
                setWorkspace('analyzer');
              }}
            />
          </div>
          {workspace === 'analyzer' && (
            <SessionAnalyzerTab
              analysis={analysis}
              loading={loadingSample}
              onAnalysisChange={setAnalysis}
              onUploadZip={(f) => void handleUploadZip(f)}
              onLoadSample={() => void handleLoadSample()}
            />
          )}
          {workspace === 'compare' && <CompareVersionsTab />}
          {workspace === 'docs' && <TestPlanDocsTab />}
          {workspace === 'preview' && <VisualPreviewTab labInfo={labInfo} />}
        </main>
      </div>

      <OfflineIndicator />
    </div>
  );
}

export default App;
