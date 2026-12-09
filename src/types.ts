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

export interface ProbeEventRow {
  wall_time_ms: number;
  elapsed_realtime_ms: number;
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
  rawData?: Record<string, unknown>;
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
  source: 'getevent' | 'logcat' | 'probe' | 'marker' | 'sync';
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
  probeRowsCount: number;
  probeMemoryCount: number;
  probeAccessibilityCount: number;
  probeUsageCount: number;
  decodedHome: DecodedHomeEvent[];
  getLines: string[];
  logLines: string[];
  probeRows: ProbeEventRow[];
  clockSyncs: ClockSyncEntry[];
  eventMarkers: EventMarkerEntry[];
  timeline: TimelineItem[];
  artifacts: {
    relatorioTxt: string;
    sondaResumoTxt: string;
    homeEventsExtractTxt: string;
    homeEventDecodeTxt: string;
    focusEventsExtractTxt: string;
    probeEventsCsv: string;
  };
  discoveredFiles: string[];
}
