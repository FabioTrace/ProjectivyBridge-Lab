export interface LabInfo {
  version: string;
  versionDetails: string[];
  probePackage: string;
  probeVersionName: string;
  minSdk: number;
  targetSdk: number;
  compileSdk: number;
  adbAvailable: boolean;
  runtimeMode: string;
}

export interface DocEntry {
  id: string;
  title: string;
  path: string;
  content: string;
}

export interface SondaSourceFile {
  name: string;
  path: string;
  language: string;
  content: string;
}

export interface CompareFileEntry {
  relPath: string;
  status: 'ADICIONADO' | 'REMOVIDO' | 'ALTERADO' | 'IGUAL';
  hashA?: string;
  hashB?: string;
  sizeA?: number;
  sizeB?: number;
  isPriorityJava: boolean;
}

export interface CompareResponse {
  baseA: string;
  baseB: string;
  countA: number;
  countB: number;
  changedCount: number;
  summaryText: string;
  files: CompareFileEntry[];
}

export interface CompareDiffResponse {
  relPath: string;
  status: string;
  patch: string;
  contentA: string;
  contentB: string;
}

export interface DecodedHomeEvent {
  timestamp: string;
  code: string;
  action: 'DOWN' | 'UP' | 'REPEAT' | string;
  raw: string;
}

export interface WatchedProcessInfo {
  process: string;
  importance: number;
  lru: number;
}

export interface ProbeEventRow {
  wall_time_ms: number;
  elapsed_realtime_ms: number;
  uptime_ms?: number;
  source: string;
  type: string;
  package_name?: string;
  class_name?: string;
  event_type?: number;
  avail_mem_bytes?: number;
  total_mem_bytes?: number;
  probe_pss_kb?: number;
  low_memory?: boolean;
  device_uptime_ms?: number;
  watched_processes?: WatchedProcessInfo[];
  rawData?: Record<string, unknown>;
}

export interface FocusSampleEntry {
  uptimeSec?: number;
  displayTime: string;
  currentFocus?: string;
  focusedApp?: string;
  raw: string;
}

export interface LatencyMeasurement {
  from: string;
  to: string;
  deltaMs: number;
}

export interface SessionDiagnostics {
  clockOffsetMs: number | null;
  clockDriftMs: number | null;
  homePressCount: number;
  measuredLatenciesMs: LatencyMeasurement[];
  amazonFlashDetected: boolean;
  amazonOccurrences: string[];
  projectivyEventsCount: number;
  keylayoutHints: string[];
}

export interface ClockSyncEntry {
  marker: string;
  host_utc_before_ms: number;
  device_proc_uptime: string;
  host_utc_after_ms: number;
  host_midpoint_utc_ms: number;
}

export interface EventMarkerEntry {
  label: string;
  host_utc_before_ms: number;
  device_proc_uptime: string;
  host_utc_after_ms: number;
  host_midpoint_utc_ms: number;
}

export interface TimelineItem {
  id: string;
  orderMs: number;
  displayTime: string;
  source: 'getevent' | 'logcat' | 'probe' | 'marker' | 'sync' | 'focus' | 'bridge';
  category: string;
  summary: string;
  detail?: string;
}

export interface SessionAnalysisResult {
  sessionName: string;
  isSample?: boolean;
  permissionsStatus: string;
  homeFinding: string;
  getLinesCount: number;
  decodedHomeCount: number;
  logLinesCount: number;
  bridgeLinesCount: number;
  focusSamplesCount: number;
  probeRowsCount: number;
  probeMemoryCount: number;
  probeAccessibilityCount: number;
  probeUsageCount: number;
  decodedHome: DecodedHomeEvent[];
  getLines: string[];
  logLines: string[];
  bridgeLines: string[];
  focusSamples: FocusSampleEntry[];
  probeRows: ProbeEventRow[];
  clockSyncs: ClockSyncEntry[];
  eventMarkers: EventMarkerEntry[];
  diagnostics: SessionDiagnostics;
  timeline: TimelineItem[];
  artifacts: {
    relatorioTxt: string;
    sondaResumoTxt: string;
    homeEventsExtractTxt: string;
    homeEventDecodeTxt: string;
    focusEventsExtractTxt: string;
    bridgeEventsExtractTxt: string;
    probeEventsCsv: string;
  };
  discoveredFiles: string[];
}
