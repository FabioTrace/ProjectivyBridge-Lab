import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import AdmZip from 'adm-zip';
import { createTwoFilesPatch } from 'diff';
import { createServer as createViteServer } from 'vite';
import type {
  ClockSyncEntry,
  CompareFileEntry,
  DecodedHomeEvent,
  EventMarkerEntry,
  ProbeEventRow,
  SessionAnalysisResult,
  TimelineItem,
} from './src/types.ts';

const ROOT_DIR = process.cwd();
const PORT = 3000;
const PRIORITY_JAVA_FILES = new Set([
  'Guard.java',
  'RamGuardian.java',
  'ManagerActivity.java',
  'HomeLaunchPolicy.java',
  'AlarmTuning.java',
  'AlarmConfig.java',
]);

function readFileSafe(relPath: string): string {
  const full = path.join(ROOT_DIR, relPath);
  if (!fs.existsSync(full)) return '';
  return fs.readFileSync(full, 'utf-8');
}

function checkAdbBinary(): boolean {
  try {
    execFileSync('which', ['adb'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function sha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex').toUpperCase();
}

function normalizeZipEntries(zipPath: string, stripTopIfSrcInside: boolean): Map<string, Buffer> {
  const zip = new AdmZip(zipPath);
  const entries = zip.getEntries().filter((e) => !e.isDirectory);
  let prefix = '';

  if (stripTopIfSrcInside) {
    const hasTopSrc = entries.some((e) => e.entryName.startsWith('src/'));
    if (!hasTopSrc) {
      const candidatePrefixes = new Set<string>();
      for (const e of entries) {
        const parts = e.entryName.split('/');
        if (parts.length > 2 && parts[1] === 'src') {
          candidatePrefixes.add(parts[0] + '/');
        }
      }
      if (candidatePrefixes.size === 1) {
        prefix = Array.from(candidatePrefixes)[0];
      }
    }
  }

  const map = new Map<string, Buffer>();
  for (const entry of entries) {
    let rel = entry.entryName.replace(/\\/g, '/');
    if (prefix && rel.startsWith(prefix)) {
      rel = rel.slice(prefix.length);
    }
    if (!rel) continue;
    map.set(rel, entry.getData());
  }
  return map;
}

function buildComparisonData() {
  const zipAPath = path.join(ROOT_DIR, 'Referencias', 'ProjectivyBridge-2.8.2-revisado.zip');
  const zipBPath = path.join(ROOT_DIR, 'Referencias', 'ProjectivyBridge-2.9.0.zip');

  if (!fs.existsSync(zipAPath) || !fs.existsSync(zipBPath)) {
    throw new Error('Os ZIPs de referência 2.8.2 e 2.9.0 não foram encontrados em Referencias.');
  }

  const mapA = normalizeZipEntries(zipAPath, true);
  const mapB = normalizeZipEntries(zipBPath, true);
  const allPaths = Array.from(new Set([...mapA.keys(), ...mapB.keys()])).sort();

  const files: CompareFileEntry[] = [];
  const changedLines: string[] = [];

  for (const relPath of allPaths) {
    const bufA = mapA.get(relPath);
    const bufB = mapB.get(relPath);
    const baseName = path.basename(relPath);
    const isPriorityJava = PRIORITY_JAVA_FILES.has(baseName);

    if (!bufA && bufB) {
      const hashB = sha256(bufB);
      files.push({ relPath, status: 'ADICIONADO', hashB, sizeB: bufB.length, isPriorityJava });
      changedLines.push(`ADICIONADO: ${relPath}`);
    } else if (bufA && !bufB) {
      const hashA = sha256(bufA);
      files.push({ relPath, status: 'REMOVIDO', hashA, sizeA: bufA.length, isPriorityJava });
      changedLines.push(`REMOVIDO: ${relPath}`);
    } else if (bufA && bufB) {
      const hashA = sha256(bufA);
      const hashB = sha256(bufB);
      if (hashA !== hashB) {
        files.push({
          relPath,
          status: 'ALTERADO',
          hashA,
          hashB,
          sizeA: bufA.length,
          sizeB: bufB.length,
          isPriorityJava,
        });
        changedLines.push(`ALTERADO: ${relPath}`);
      } else {
        files.push({
          relPath,
          status: 'IGUAL',
          hashA,
          hashB,
          sizeA: bufA.length,
          sizeB: bufB.length,
          isPriorityJava,
        });
      }
    }
  }

  const summaryText = [
    'COMPARAÇÃO ESTÁTICA DAS REFERÊNCIAS',
    'Base A: ProjectivyBridge 2.8.2 revisado',
    'Base B: ProjectivyBridge 2.9.0',
    `Arquivos 2.8.2: ${mapA.size}`,
    `Arquivos 2.9.0: ${mapB.size}`,
    `Arquivos diferentes/adicionados/removidos: ${changedLines.length}`,
    '',
    'LISTA DE DIFERENÇAS',
    ...changedLines,
    '',
    'NOTAS',
    'Esta comparação usa hashes SHA-256 dos arquivos extraídos. Os arquivos originais em Referencias permanecem intactos para auditoria.',
    'Para diferenças linha a linha, selecione qualquer arquivo alterado na lista ao lado.',
  ].join('\n');

  return {
    mapA,
    mapB,
    response: {
      baseA: 'ProjectivyBridge 2.8.2 revisado',
      baseB: 'ProjectivyBridge 2.9.0',
      countA: mapA.size,
      countB: mapB.size,
      changedCount: changedLines.length,
      summaryText,
      files,
    },
  };
}

interface RawSessionInputs {
  sessionName?: string;
  getevent?: string;
  geteventErr?: string;
  logcat?: string;
  logcatErr?: string;
  focusLive?: string;
  keylayoutHits?: string;
  probeJsonl?: string;
  clockSyncJsonl?: string;
  eventMarkersJsonl?: string;
  sessionInfo?: string;
  discoveredFiles?: string[];
  isSample?: boolean;
}

function csvEscape(val: unknown): string {
  if (val === undefined || val === null) return '';
  const s = String(val);
  if (s.includes('"') || s.includes(',') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function parseUptimeSeconds(raw?: string): number | null {
  if (!raw) return null;
  const m = /^\s*([0-9]+(?:\.[0-9]+)?)/.exec(raw);
  if (!m) return null;
  const val = parseFloat(m[1]);
  return Number.isNaN(val) ? null : val;
}

function parseFocusLive(focusText: string): Array<{
  uptimeSec?: number;
  displayTime: string;
  currentFocus?: string;
  focusedApp?: string;
  raw: string;
}> {
  if (!focusText.trim()) return [];
  const samples: Array<{
    uptimeSec?: number;
    displayTime: string;
    currentFocus?: string;
    focusedApp?: string;
    raw: string;
  }> = [];

  let currentUptime: number | undefined;
  for (const line of focusText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const upMatch = /^UPTIME=(.+)$/.exec(trimmed);
    if (upMatch) {
      const sec = parseUptimeSeconds(upMatch[1]);
      if (sec !== null) currentUptime = sec;
      continue;
    }
    if (trimmed.includes('mCurrentFocus') || trimmed.includes('mFocusedApp')) {
      const isCurrent = trimmed.includes('mCurrentFocus');
      const pkgMatch = /(mCurrentFocus|mFocusedApp)=([^\n]+)/.exec(trimmed);
      samples.push({
        uptimeSec: currentUptime,
        displayTime: currentUptime !== undefined ? `[${currentUptime.toFixed(3)}s]` : 'focus-live',
        currentFocus: isCurrent ? (pkgMatch ? pkgMatch[2].trim() : trimmed) : undefined,
        focusedApp: !isCurrent ? (pkgMatch ? pkgMatch[2].trim() : trimmed) : undefined,
        raw: trimmed,
      });
    }
  }
  return samples;
}

function analyzeSessionInputs(input: RawSessionInputs): SessionAnalysisResult {
  const getText = input.getevent || '';
  const logText = input.logcat || '';
  const getErr = input.geteventErr || '';
  const focusText = input.focusLive || '';
  const keylayoutText = input.keylayoutHits || '';
  const probeText = input.probeJsonl || '';
  const clockText = input.clockSyncJsonl || '';
  const markersText = input.eventMarkersJsonl || '';

  const getRawLines = getText.split(/\r?\n/);
  const logRawLines = logText.split(/\r?\n/);

  const getLines = getRawLines.filter((line) =>
    /(?:KEY_HOME|KEY_HOMEPAGE|KEYCODE_HOME|EV_KEY.*(?:0066|00ac|HOME)|\bHOME\b)/i.test(line)
  );
  const logLines = logRawLines.filter((line) =>
    /(?:KEYCODE_HOME|KEY_HOME|ActivityTaskManager|WindowManager|Displayed |START u\d|ResumedActivity|mCurrentFocus|InputDispatcher|PhoneWindowManager)/i.test(
      line
    )
  );
  const bridgeLines = logRawLines.filter((line) =>
    /(?:ProjectivyBridge|RamGuardian|HomeLaunchPolicy|AlarmTuning|AlarmConfig|\bGuard\b)/i.test(line)
  );

  const decodedHome: DecodedHomeEvent[] = [];
  const evRegex = /^\s*\[\s*([0-9.]+)\]\s+(?:\S+:\s*)?EV_KEY\s+(\S+)\s+(\S+)/;
  for (const line of getRawLines) {
    const m = evRegex.exec(line);
    if (!m) continue;
    const [, ts, code, value] = m;
    const isHome = /^(?:KEY_HOME|KEY_HOMEPAGE|0*66|0x0*66|0*102|0*ac|0x0*ac|0*172)$/i.test(code);
    if (!isHome) continue;
    let action = `VALOR=${value}`;
    if (/^(?:1|00000001|DOWN)$/i.test(value)) action = 'DOWN';
    else if (/^(?:0|00000000|UP)$/i.test(value)) action = 'UP';
    else if (/^(?:2|00000002|REPEAT)$/i.test(value)) action = 'REPEAT';
    decodedHome.push({ timestamp: ts, code, action, raw: line });
  }

  let permissionsStatus = 'getevent sem saída detectável';
  if (/(?:permission denied|access denied|operation not permitted)/i.test(getErr)) {
    permissionsStatus = 'getevent bloqueado por permissão';
  } else if (getText.length > 0) {
    permissionsStatus = 'getevent produziu dados (verificar conteúdo)';
  }

  let homeFinding =
    'Nenhuma linha HOME foi reconhecida automaticamente. A captura pode não ter exposto o evento ou o código pode depender do keylayout.';
  if (decodedHome.length > 0) {
    homeFinding =
      'Eventos EV_KEY candidatos a HOME (KEY_HOME / KEY_HOMEPAGE) foram decodificados. Confira home-event-decode.txt e o keylayout para confirmar o significado.';
  } else if (getLines.length > 0) {
    homeFinding =
      'Linhas candidatas HOME foram encontradas, mas não foi possível decodificar uma sequência DOWN/UP com segurança.';
  } else if (permissionsStatus.includes('bloqueado')) {
    homeFinding =
      'Não foi possível ler os eventos brutos: permissão negada. Isso não prova que o controle não enviou HOME.';
  }

  const probeRows: ProbeEventRow[] = [];
  for (const line of probeText.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const o = JSON.parse(line);
      const d = (o.data || {}) as Record<string, unknown>;
      probeRows.push({
        wall_time_ms: Number(o.wall_time_ms || 0),
        elapsed_realtime_ms: Number(o.elapsed_realtime_ms || 0),
        uptime_ms: o.uptime_ms !== undefined ? Number(o.uptime_ms) : undefined,
        source: String(o.source || 'android_probe'),
        type: String(o.type || ''),
        package_name: d.package ? String(d.package) : undefined,
        class_name: d.class ? String(d.class) : undefined,
        event_type: d.event_type !== undefined ? Number(d.event_type) : undefined,
        avail_mem_bytes: d.avail_mem_bytes !== undefined ? Number(d.avail_mem_bytes) : undefined,
        total_mem_bytes: d.total_mem_bytes !== undefined ? Number(d.total_mem_bytes) : undefined,
        probe_pss_kb: d.probe_pss_kb !== undefined ? Number(d.probe_pss_kb) : undefined,
        low_memory: d.low_memory !== undefined ? Boolean(d.low_memory) : undefined,
        device_uptime_ms: d.device_uptime_ms !== undefined ? Number(d.device_uptime_ms) : undefined,
        watched_processes: Array.isArray(d.watched_processes)
          ? (d.watched_processes as ProbeEventRow['watched_processes'])
          : undefined,
        rawData: d,
      });
    } catch {
      // Ignore malformed line
    }
  }

  const clockSyncs: ClockSyncEntry[] = [];
  for (const line of clockText.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      clockSyncs.push(JSON.parse(line));
    } catch {
      // Ignore
    }
  }

  const eventMarkers: EventMarkerEntry[] = [];
  for (const line of markersText.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      eventMarkers.push(JSON.parse(line));
    } catch {
      // Ignore
    }
  }

  const focusSamples = parseFocusLive(focusText);

  // Compute real host-UTC <-> monotonic-uptime offset & drift
  const syncOffsets: number[] = [];
  for (const s of clockSyncs) {
    const upSec = parseUptimeSeconds(s.device_proc_uptime);
    if (upSec !== null && s.host_midpoint_utc_ms) {
      syncOffsets.push(Math.round(s.host_midpoint_utc_ms - upSec * 1000));
    }
  }
  const clockOffsetMs = syncOffsets.length > 0 ? syncOffsets[0] : null;
  const clockDriftMs =
    syncOffsets.length >= 2 ? syncOffsets[syncOffsets.length - 1] - syncOffsets[0] : null;

  const uptimeSecToWallMs = (sec: number): number => {
    if (clockOffsetMs !== null) return Math.round(clockOffsetMs + sec * 1000);
    return Math.round(sec * 1000);
  };

  // Detect Amazon launcher appearances across logcat, focus-live, and probe events
  const amazonOccurrences: string[] = [];
  for (const l of logRawLines) {
    if (/com\.amazon\.tv\.launcher|com\.amazon\.firehomestarter/i.test(l)) {
      amazonOccurrences.push(`[logcat] ${l.trim()}`);
    }
  }
  for (const f of focusSamples) {
    if (/com\.amazon\.tv\.launcher|com\.amazon\.firehomestarter/i.test(f.raw)) {
      amazonOccurrences.push(`[focus-live ${f.displayTime}] ${f.raw}`);
    }
  }
  for (const p of probeRows) {
    if (
      p.package_name &&
      /com\.amazon\.tv\.launcher|com\.amazon\.firehomestarter/i.test(p.package_name)
    ) {
      amazonOccurrences.push(`[probe ${p.type}] ${p.package_name} (${p.class_name || '-'})`);
    }
  }

  // Measure HOME -> Projectivy / Launcher latency from monotonic timestamps
  const measuredLatenciesMs: Array<{ from: string; to: string; deltaMs: number }> = [];
  const homePressTimesSec: number[] = [];
  for (const d of decodedHome) {
    if (d.action === 'UP' || d.action === 'DOWN') {
      const t = parseFloat(d.timestamp);
      if (!Number.isNaN(t) && d.action === 'UP') homePressTimesSec.push(t);
    }
  }
  if (homePressTimesSec.length === 0) {
    for (const l of logLines) {
      if (/InputDispatcher.*KEYCODE_HOME|PhoneWindowManager.*KEYCODE_HOME/i.test(l)) {
        const m = /^\s*([0-9]+\.[0-9]+)\s+/.exec(l);
        if (m) homePressTimesSec.push(parseFloat(m[1]));
      }
    }
  }
  const projectivyDisplayedSec: Array<{ sec: number; label: string }> = [];
  for (const l of logLines) {
    if (/(?:Displayed|mCurrentFocus|ResumedActivity).*projengmenu/i.test(l)) {
      const m = /^\s*([0-9]+\.[0-9]+)\s+/.exec(l);
      if (m) projectivyDisplayedSec.push({ sec: parseFloat(m[1]), label: l.trim().slice(0, 90) });
    }
  }
  for (const pressSec of homePressTimesSec) {
    const nextMatch = projectivyDisplayedSec.find((p) => p.sec >= pressSec && p.sec - pressSec <= 10);
    if (nextMatch) {
      measuredLatenciesMs.push({
        from: `HOME @ ${pressSec.toFixed(3)}s`,
        to: `Projectivy @ ${nextMatch.sec.toFixed(3)}s`,
        deltaMs: Math.round((nextMatch.sec - pressSec) * 1000),
      });
    }
  }

  const keylayoutHints = keylayoutText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const memCount = probeRows.filter((r) => r.type === 'memory_sample').length;
  const accCount = probeRows.filter((r) => r.type === 'accessibility_event').length;
  const usageCount = probeRows.filter((r) => r.type === 'usage_event').length;

  const probeCsvHeader =
    'wall_time_ms,elapsed_realtime_ms,uptime_ms,source,type,package,class,event_type,avail_mem_bytes,total_mem_bytes,probe_pss_kb,low_memory';
  const probeCsvLines = probeRows.map((r) =>
    [
      r.wall_time_ms,
      r.elapsed_realtime_ms,
      r.uptime_ms ?? '',
      csvEscape(r.source),
      csvEscape(r.type),
      csvEscape(r.package_name),
      csvEscape(r.class_name),
      r.event_type ?? '',
      r.avail_mem_bytes ?? '',
      r.total_mem_bytes ?? '',
      r.probe_pss_kb ?? '',
      r.low_memory ?? '',
    ].join(',')
  );
  const probeEventsCsv = probeRows.length > 0 ? [probeCsvHeader, ...probeCsvLines].join('\n') : '';

  const sondaResumoTxt =
    probeRows.length > 0
      ? [
          'SONDA INTERNA — RESUMO',
          `Linhas válidas: ${probeRows.length}`,
          `Amostras de memória: ${memCount}`,
          `Eventos de acessibilidade/janela: ${accCount}`,
          `Eventos UsageStats: ${usageCount}`,
          '',
          'Observação: eventos de acessibilidade dependem da ativação manual do serviço; UsageStats depende da autorização do usuário. Nenhum deles representa interceptação garantida do botão HOME.',
        ].join('\n')
      : '';

  const nowIso = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  const relatorioTxt = [
    'PROJECTIVYBRIDGE LAB — RELATÓRIO DE CAPTURA HOME',
    `Gerado: ${nowIso}`,
    '',
    'RESULTADO DA COLETA',
    `- getevent: ${permissionsStatus}`,
    `- Linhas HOME candidatas em getevent: ${getLines.length}`,
    `- Eventos DOWN/UP/REPEAT decodificados (KEY_HOME / KEY_HOMEPAGE): ${decodedHome.length}`,
    `- Linhas relevantes em logcat: ${logLines.length}`,
    `- Linhas do ProjectivyBridge em logcat: ${bridgeLines.length}`,
    `- Amostras de foco ao vivo (focus-live): ${focusSamples.length}`,
    `- Registros válidos da Sonda APK: ${probeRows.length} (memória=${memCount}, acessibilidade=${accCount}, usage=${usageCount})`,
    `- Alinhamento de relógio: ${
      clockOffsetMs !== null
        ? `offset=${clockOffsetMs} ms${clockDriftMs !== null ? `, drift=${clockDriftMs} ms` : ''}`
        : 'clock-sync ausente'
    }`,
    `- Launcher Amazon detectado: ${amazonOccurrences.length > 0 ? `SIM (${amazonOccurrences.length} ocorrência(s))` : 'Não detectado'}`,
    ...(measuredLatenciesMs.length > 0
      ? measuredLatenciesMs.map((m) => `- Latência medida (${m.from} -> ${m.to}): ${m.deltaMs} ms`)
      : []),
    '',
    'INTERPRETAÇÃO INICIAL',
    `- ${homeFinding}`,
    '- logcat, focus-live e dumpsys ajudam a reconstruir mudanças de atividade/janela, mas não garantem registrar cada evento HOME interno.',
    '- KEYCODE_HOME (Android) é tratado pelo framework e não é entregue normalmente aos aplicativos. O evento bruto do kernel pode usar KEY_HOME (102/0x66) ou KEY_HOMEPAGE (172/0xac) conforme o .kl.',
    '- Ausência de registro não equivale à ausência do pressionamento. Verifique permissões, dispositivo de entrada e keylayout.',
    '',
    'IMPORTANTE',
    'Este relatório é diagnóstico preliminar. Não atribui causalidade nem declara que a Amazon apareceu sem evidência temporal suficiente.',
  ].join('\n');

  const homeEventDecodeTxt = decodedHome
    .map((d) => `${d.timestamp} | ${d.code} | ${d.action} | ${d.raw}`)
    .join('\n');

  // Build unified aligned timeline
  const timeline: TimelineItem[] = [];

  clockSyncs.forEach((c, idx) => {
    timeline.push({
      id: `sync-${idx}`,
      orderMs: c.host_midpoint_utc_ms,
      displayTime: new Date(c.host_midpoint_utc_ms).toISOString().slice(11, 23),
      source: 'sync',
      category: 'clock-sync',
      summary: `Marcador de relógio: ${c.marker}`,
      detail: `uptime=${c.device_proc_uptime} | midpoint=${c.host_midpoint_utc_ms}`,
    });
  });

  eventMarkers.forEach((m, idx) => {
    timeline.push({
      id: `marker-${idx}`,
      orderMs: m.host_midpoint_utc_ms,
      displayTime: new Date(m.host_midpoint_utc_ms).toISOString().slice(11, 23),
      source: 'marker',
      category: 'Observação manual',
      summary: m.label,
      detail: `uptime=${m.device_proc_uptime}`,
    });
  });

  probeRows.forEach((r, idx) => {
    let summary = r.type;
    let detail = '';
    if (r.type === 'memory_sample') {
      const availMb = r.avail_mem_bytes ? (r.avail_mem_bytes / (1024 * 1024)).toFixed(1) : '?';
      const totalMb = r.total_mem_bytes ? (r.total_mem_bytes / (1024 * 1024)).toFixed(0) : '?';
      const procSummary = r.watched_processes?.length
        ? ' | ' + r.watched_processes.map((p) => `${p.process}(imp=${p.importance})`).join(', ')
        : '';
      summary = `Memória disponível: ${availMb} MB / ${totalMb} MB (PSS Sonda: ${r.probe_pss_kb ?? '?'} KB)${procSummary}`;
      detail = `${r.low_memory ? 'low_memory=true' : 'low_memory=false'}${r.uptime_ms !== undefined ? ` | uptime=${r.uptime_ms}ms` : ''}`;
    } else if (r.type === 'usage_event' || r.type === 'accessibility_event') {
      summary = `${r.package_name || '?'} (${r.class_name || '-'})`;
      detail = `event_type=${r.event_type ?? '-'}${r.uptime_ms !== undefined ? ` | uptime=${r.uptime_ms}ms` : ''}`;
    } else {
      detail = JSON.stringify(r.rawData || {});
    }
    timeline.push({
      id: `probe-${idx}`,
      orderMs: r.wall_time_ms,
      displayTime: r.wall_time_ms ? new Date(r.wall_time_ms).toISOString().slice(11, 23) : `${r.elapsed_realtime_ms}ms`,
      source: 'probe',
      category: r.type,
      summary,
      detail,
    });
  });

  decodedHome.forEach((d, idx) => {
    const tsNum = parseFloat(d.timestamp);
    timeline.push({
      id: `get-${idx}`,
      orderMs: uptimeSecToWallMs(tsNum),
      displayTime: `[${d.timestamp}s]`,
      source: 'getevent',
      category: `EV_KEY ${d.action}`,
      summary: `${d.code} -> ${d.action}`,
      detail: d.raw,
    });
  });

  focusSamples.forEach((f, idx) => {
    const orderMs = f.uptimeSec !== undefined ? uptimeSecToWallMs(f.uptimeSec) : idx;
    timeline.push({
      id: `focus-${idx}`,
      orderMs,
      displayTime: f.displayTime,
      source: 'focus',
      category: f.currentFocus ? 'mCurrentFocus' : 'mFocusedApp',
      summary: f.currentFocus || f.focusedApp || f.raw,
      detail: f.raw,
    });
  });

  logLines.slice(0, 120).forEach((line, idx) => {
    const monoMatch = /^\s*([0-9]+\.[0-9]+)\s+/.exec(line);
    let orderMs = idx;
    let displayTime = `log #${idx + 1}`;
    if (monoMatch) {
      const sec = parseFloat(monoMatch[1]);
      displayTime = `[${sec.toFixed(3)}s]`;
      orderMs = uptimeSecToWallMs(sec);
    }
    timeline.push({
      id: `log-${idx}`,
      orderMs,
      displayTime,
      source: 'logcat',
      category: 'logcat',
      summary: line.trim().slice(0, 180),
      detail: line,
    });
  });

  bridgeLines.slice(0, 80).forEach((line, idx) => {
    const monoMatch = /^\s*([0-9]+\.[0-9]+)\s+/.exec(line);
    let orderMs = idx;
    let displayTime = `bridge #${idx + 1}`;
    if (monoMatch) {
      const sec = parseFloat(monoMatch[1]);
      displayTime = `[${sec.toFixed(3)}s]`;
      orderMs = uptimeSecToWallMs(sec);
    }
    timeline.push({
      id: `bridge-${idx}`,
      orderMs,
      displayTime,
      source: 'bridge',
      category: 'ProjectivyBridge',
      summary: line.trim().slice(0, 180),
      detail: line,
    });
  });

  timeline.sort((a, b) => a.orderMs - b.orderMs);

  return {
    sessionName: input.sessionName || 'Sessão analisada',
    isSample: input.isSample,
    permissionsStatus,
    homeFinding,
    getLinesCount: getLines.length,
    decodedHomeCount: decodedHome.length,
    logLinesCount: logLines.length,
    bridgeLinesCount: bridgeLines.length,
    focusSamplesCount: focusSamples.length,
    probeRowsCount: probeRows.length,
    probeMemoryCount: memCount,
    probeAccessibilityCount: accCount,
    probeUsageCount: usageCount,
    decodedHome,
    getLines,
    logLines,
    bridgeLines,
    focusSamples,
    probeRows,
    clockSyncs,
    eventMarkers,
    diagnostics: {
      clockOffsetMs,
      clockDriftMs,
      homePressCount: homePressTimesSec.length || Math.ceil(decodedHome.length / 2),
      measuredLatenciesMs,
      amazonFlashDetected: amazonOccurrences.length > 0,
      amazonOccurrences,
      projectivyEventsCount: bridgeLines.length,
      keylayoutHints,
    },
    timeline,
    artifacts: {
      relatorioTxt,
      sondaResumoTxt,
      homeEventsExtractTxt: getLines.join('\n'),
      homeEventDecodeTxt,
      focusEventsExtractTxt: logLines.join('\n'),
      bridgeEventsExtractTxt: bridgeLines.join('\n'),
      probeEventsCsv,
    },
    discoveredFiles: input.discoveredFiles || [],
  };
}

function getSampleFixtureInputs(): RawSessionInputs {
  const baseWall = 1765320000000;
  const baseUptime = 4120.5;
  return {
    sessionName: 'EXEMPLO_HOME_20261209 (dados ilustrativos de teste)',
    isSample: true,
    sessionInfo:
      'ProjectivyBridge Lab 0.2.8 HIBRIDO\nModo: coleta passiva (exemplo de fixture para demonstração do analisador)',
    clockSyncJsonl: [
      JSON.stringify({
        marker: 'session_start',
        host_utc_before_ms: baseWall - 12,
        device_proc_uptime: `${baseUptime.toFixed(2)} 7890.11`,
        host_utc_after_ms: baseWall + 12,
        host_midpoint_utc_ms: baseWall,
      }),
      JSON.stringify({
        marker: 'session_end',
        host_utc_before_ms: baseWall + 14992,
        device_proc_uptime: `${(baseUptime + 15).toFixed(2)} 7915.40`,
        host_utc_after_ms: baseWall + 15016,
        host_midpoint_utc_ms: baseWall + 15004,
      }),
    ].join('\n'),
    eventMarkersJsonl: [
      JSON.stringify({
        label: 'HOME pressionado (1x com YouTube aberto)',
        host_utc_before_ms: baseWall + 4100,
        device_proc_uptime: `${(baseUptime + 4.1).toFixed(2)} 7898.20`,
        host_utc_after_ms: baseWall + 4124,
        host_midpoint_utc_ms: baseWall + 4112,
      }),
      JSON.stringify({
        label: 'Piscada rápida da Amazon antes do Projectivy assumir',
        host_utc_before_ms: baseWall + 4340,
        device_proc_uptime: `${(baseUptime + 4.34).toFixed(2)} 7898.60`,
        host_utc_after_ms: baseWall + 4360,
        host_midpoint_utc_ms: baseWall + 4350,
      }),
    ].join('\n'),
    getevent: [
      `[    ${(baseUptime + 4.105).toFixed(6)}] /dev/input/event2: EV_KEY       KEY_HOMEPAGE         DOWN`,
      `[    ${(baseUptime + 4.105).toFixed(6)}] /dev/input/event2: EV_SYN       SYN_REPORT           00000000`,
      `[    ${(baseUptime + 4.198).toFixed(6)}] /dev/input/event2: EV_KEY       KEY_HOMEPAGE         UP`,
      `[    ${(baseUptime + 4.198).toFixed(6)}] /dev/input/event2: EV_SYN       SYN_REPORT           00000000`,
    ].join('\n'),
    focusLive: [
      `UPTIME=${(baseUptime + 3.8).toFixed(2)} 7897.50`,
      `mCurrentFocus=Window{19b4a2 u0 com.amazon.firetv.youtube/dev.cobalt.app.MainActivity}`,
      `UPTIME=${(baseUptime + 4.35).toFixed(2)} 7898.62`,
      `mCurrentFocus=Window{7e112c u0 com.amazon.tv.launcher/com.amazon.tv.launcher.ui.HomeActivity_v2}`,
      `UPTIME=${(baseUptime + 4.85).toFixed(2)} 7899.30`,
      `mCurrentFocus=Window{a8c21d u0 com.spocky.projengmenu/com.spocky.projengmenu.ui.home.MainActivity}`,
    ].join('\n'),
    keylayoutHits: '/vendor/usr/keylayout/Vendor_0171_Product_0419.kl:12:key 172   HOME',
    logcat: [
      `    ${(baseUptime + 4.112).toFixed(3)}  1245  1310 I InputDispatcher: Delivering key KEYCODE_HOME action=0`,
      `    ${(baseUptime + 4.205).toFixed(3)}  1245  1310 I PhoneWindowManager: InterceptKeyTq keycode=KEYCODE_HOME down=false`,
      `    ${(baseUptime + 4.235).toFixed(3)}  1245  1412 I ActivityTaskManager: START u0 {act=android.intent.action.MAIN cat=[android.intent.category.HOME] cmp=com.amazon.tv.launcher/.ui.HomeActivity_v2}`,
      `    ${(baseUptime + 4.260).toFixed(3)}  3412  3412 I ProjectivyBridge/Guard: Detected Amazon launcher transition; invoking HomeLaunchPolicy`,
      `    ${(baseUptime + 4.290).toFixed(3)}  1245  1412 I ActivityTaskManager: START u0 {act=android.intent.action.MAIN cat=[android.intent.category.HOME] flg=0x10200000 cmp=com.spocky.projengmenu/.ui.home.MainActivity}`,
      `    ${(baseUptime + 4.530).toFixed(3)}  1245  1298 I ActivityTaskManager: Displayed com.spocky.projengmenu/.ui.home.MainActivity: +240ms`,
      `    ${(baseUptime + 4.540).toFixed(3)}  1245  1289 I WindowManager: mCurrentFocus=Window{a8c21d u0 com.spocky.projengmenu/com.spocky.projengmenu.ui.home.MainActivity}`,
    ].join('\n'),
    probeJsonl: [
      JSON.stringify({
        wall_time_ms: baseWall + 500,
        elapsed_realtime_ms: 4121000,
        uptime_ms: Math.round((baseUptime + 0.5) * 1000),
        session_id: 'EXEMPLO_HOME',
        source: 'android_probe',
        type: 'service_started',
        data: { api: 28 },
      }),
      JSON.stringify({
        wall_time_ms: baseWall + 2000,
        elapsed_realtime_ms: 4122500,
        uptime_ms: Math.round((baseUptime + 2.0) * 1000),
        session_id: 'EXEMPLO_HOME',
        source: 'android_probe',
        type: 'memory_sample',
        data: {
          avail_mem_bytes: 412000000,
          total_mem_bytes: 1024000000,
          low_memory: false,
          probe_pss_kb: 8420,
          device_uptime_ms: Math.round((baseUptime + 2.0) * 1000),
          watched_processes: [
            { process: 'com.spocky.projengmenu', importance: 400, lru: 2 },
            { process: 'com.amazon.tv.launcher', importance: 300, lru: 1 },
          ],
        },
      }),
      JSON.stringify({
        wall_time_ms: baseWall + 4250,
        elapsed_realtime_ms: 4124750,
        uptime_ms: Math.round((baseUptime + 4.25) * 1000),
        session_id: 'EXEMPLO_HOME',
        source: 'android_probe',
        type: 'usage_event',
        data: {
          package: 'com.amazon.tv.launcher',
          class: 'com.amazon.tv.launcher.ui.HomeActivity_v2',
          event_type: 1,
          event_time_ms: baseWall + 4250,
        },
      }),
      JSON.stringify({
        wall_time_ms: baseWall + 4540,
        elapsed_realtime_ms: 4125040,
        uptime_ms: Math.round((baseUptime + 4.54) * 1000),
        session_id: 'EXEMPLO_HOME',
        source: 'android_probe',
        type: 'accessibility_event',
        data: {
          package: 'com.spocky.projengmenu',
          class: 'com.spocky.projengmenu.ui.home.MainActivity',
          event_type: 32,
          window_id: 42,
          system_uptime_ms: Math.round((baseUptime + 4.54) * 1000),
        },
      }),
      JSON.stringify({
        wall_time_ms: baseWall + 6000,
        elapsed_realtime_ms: 4126500,
        uptime_ms: Math.round((baseUptime + 6.0) * 1000),
        session_id: 'EXEMPLO_HOME',
        source: 'android_probe',
        type: 'memory_sample',
        data: {
          avail_mem_bytes: 429000000,
          total_mem_bytes: 1024000000,
          low_memory: false,
          probe_pss_kb: 8510,
          device_uptime_ms: Math.round((baseUptime + 6.0) * 1000),
          watched_processes: [
            { process: 'com.spocky.projengmenu', importance: 100, lru: 0 },
            { process: 'com.amazon.tv.launcher', importance: 300, lru: 1 },
          ],
        },
      }),
    ].join('\n'),
    discoveredFiles: [
      'session-info.txt',
      'clock-sync.jsonl',
      'event-markers.jsonl',
      'getevent-live.txt',
      'focus-live.txt',
      'input-keylayout-hits-pre.txt',
      'logcat-live.txt',
      'probe-internal.jsonl',
    ],
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/info', (_req, res) => {
    const versionTxt = readFileSafe('VERSAO.txt');
    const lines = versionTxt.split(/\r?\n/).filter((l) => l.trim());
    const gradle = readFileSafe('Sonda/app/build.gradle');
    const versionMatch = /versionName\s+'([^']+)'/.exec(gradle);
    const minMatch = /minSdk\s+(\d+)/.exec(gradle);
    const targetMatch = /targetSdk\s+(\d+)/.exec(gradle);
    const compileMatch = /compileSdk\s+(\d+)/.exec(gradle);

    res.json({
      version: versionMatch ? versionMatch[1] : '0.2.8',
      versionDetails: lines,
      probePackage: 'com.projectivybridge.labprobe',
      probeVersionName: versionMatch ? versionMatch[1] : '0.2.8',
      minSdk: minMatch ? Number(minMatch[1]) : 23,
      targetSdk: targetMatch ? Number(targetMatch[1]) : 28,
      compileSdk: compileMatch ? Number(compileMatch[1]) : 35,
      adbAvailable: checkAdbBinary(),
      runtimeMode: 'Web Lab (Node.js + Express + PWA) — captura WebUSB/Wi-Fi e analisador HOME',
    });
  });

  app.get('/api/local-bridge-script', (_req, res) => {
    const batLines = [
      '@echo off',
      'chcp 65001 >nul',
      'set "__PBL_BAT=%~f0"',
      'powershell -NoProfile -ExecutionPolicy Bypass -Command "$lines = [System.IO.File]::ReadAllLines($env:__PBL_BAT, [System.Text.Encoding]::UTF8); Invoke-Expression (($lines | Select-Object -Skip 6) -join [Environment]::NewLine)"',
      'pause',
      'exit /b',
      '# === POWERSHELL BRIDGE ===',
      '$ErrorActionPreference = "Stop"',
      'Add-Type -AssemblyName System.IO.Compression.FileSystem',
      '',
      'function Find-AdbPath {',
      '  $list = New-Object System.Collections.Generic.List[string]',
      '  $cmd = Get-Command adb.exe -ErrorAction SilentlyContinue',
      '  if ($cmd) { $list.Add($cmd.Source) }',
      '  foreach ($envDir in @($env:ANDROID_HOME, $env:ANDROID_SDK_ROOT)) {',
      '    if ($envDir) { $list.Add((Join-Path $envDir "platform-tools\\adb.exe")) }',
      '  }',
      '  if ($env:LOCALAPPDATA) {',
      '    $loc = Join-Path $env:LOCALAPPDATA "ProjectivyBridgeLab\\android-sdk-root.txt"',
      '    if (Test-Path -LiteralPath $loc) {',
      '      $r = (Get-Content -LiteralPath $loc -Raw).Trim()',
      '      if ($r) { $list.Add((Join-Path $r "platform-tools\\adb.exe")) }',
      '    }',
      '    $list.Add((Join-Path $env:LOCALAPPDATA "ProjectivyBridgeLab\\android-sdk\\platform-tools\\adb.exe"))',
      '    $list.Add((Join-Path $env:LOCALAPPDATA "ProjectivyBridgeLab\\platform-tools\\adb.exe"))',
      '    $list.Add((Join-Path $env:LOCALAPPDATA "Android\\Sdk\\platform-tools\\adb.exe"))',
      '  }',
      '  foreach ($c in $list) {',
      '    if ($c -and (Test-Path -LiteralPath $c -PathType Leaf)) { return (Resolve-Path -LiteralPath $c).Path }',
      '  }',
      '  return $null',
      '}',
      '',
      '$script:AdbPath = Find-AdbPath',
      'function Invoke-Adb {',
      '  param([string]$Serial, [string[]]$Args, [int]$TimeoutSec = 25)',
      '  if (-not $script:AdbPath) { $script:AdbPath = Find-AdbPath }',
      '  if (-not $script:AdbPath) { throw "ADB nao encontrado. Clique em Baixar ADB no Web Lab." }',
      '  $psi = New-Object System.Diagnostics.ProcessStartInfo',
      '  $psi.FileName = $script:AdbPath',
      '  $quoted = @()',
      '  foreach ($a in $Args) {',
      '    if ($a -match \'[\\s"]\') { $quoted += (\'"\' + $a.Replace(\'"\', \'\\"\') + \'"\') } else { $quoted += $a }',
      '  }',
      '  $all = @()',
      '  if ($Serial) { $all += @("-s", $Serial) }',
      '  $all += $quoted',
      '  $psi.Arguments = ($all -join " ")',
      '  $psi.UseShellExecute = $false',
      '  $psi.CreateNoWindow = $true',
      '  $psi.RedirectStandardOutput = $true',
      '  $psi.RedirectStandardError = $true',
      '  $psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8',
      '  $psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8',
      '  $p = New-Object System.Diagnostics.Process',
      '  $p.StartInfo = $psi',
      '  [void]$p.Start()',
      '  $outT = $p.StandardOutput.ReadToEndAsync()',
      '  $errT = $p.StandardError.ReadToEndAsync()',
      '  if (-not $p.WaitForExit($TimeoutSec * 1000)) {',
      '    try { $p.Kill() } catch {}',
      '    throw ("ADB timeout em " + ($Args -join " "))',
      '  }',
      '  $txt = $outT.Result',
      '  if ($errT.Result) { $txt += "`n" + $errT.Result }',
      '  return @{ text = $txt; exitCode = $p.ExitCode }',
      '}',
      '',
      'function Send-WsText {',
      '  param([System.Net.WebSockets.WebSocket]$Ws, [string]$Json)',
      '  if ($Ws.State -ne [System.Net.WebSockets.WebSocketState]::Open) { return }',
      '  $bytes = [System.Text.Encoding]::UTF8.GetBytes($Json)',
      '  $seg = New-Object System.ArraySegment[byte]($bytes, 0, $bytes.Length)',
      '  $Ws.SendAsync($seg, [System.Net.WebSockets.WebSocketMessageType]::Text, $true, [System.Threading.CancellationToken]::None).GetAwaiter().GetResult() | Out-Null',
      '}',
      '',
      'function Read-FileDelta {',
      '  param([string]$Path, [long]$Offset)',
      '  if (-not (Test-Path -LiteralPath $Path)) { return @{ offset = $Offset; text = "" } }',
      '  $fs = New-Object System.IO.FileStream($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)',
      '  try {',
      '    if ($fs.Length -le $Offset) { return @{ offset = $Offset; text = "" } }',
      '    $null = $fs.Seek($Offset, [System.IO.SeekOrigin]::Begin)',
      '    $len = [int]($fs.Length - $Offset)',
      '    $buf = New-Object byte[] $len',
      '    $read = $fs.Read($buf, 0, $len)',
      '    return @{ offset = ($Offset + $read); text = [System.Text.Encoding]::UTF8.GetString($buf, 0, $read) }',
      '  } finally { $fs.Dispose() }',
      '}',
      '',
      '$listener = New-Object System.Net.HttpListener',
      '$listener.Prefixes.Add("http://127.0.0.1:8765/")',
      '$listener.Start()',
      'Write-Host ""',
      'Write-Host "=== Ponte Wi-Fi ADB do ProjectivyBridge Lab ===" -ForegroundColor Cyan',
      'Write-Host "Ouvindo em ws://127.0.0.1:8765 (mantenha esta janela aberta durante a captura)." -ForegroundColor Green',
      'if ($script:AdbPath) { Write-Host "ADB: $script:AdbPath" -ForegroundColor Gray } else { Write-Host "ADB sera baixado quando solicitado pelo Web Lab." -ForegroundColor Yellow }',
      '',
      'try {',
      '  while ($listener.IsListening) {',
      '    $ctx = $listener.GetContext()',
      '    if (-not $ctx.Request.IsWebSocketRequest) {',
      '      $ctx.Response.AddHeader("Access-Control-Allow-Origin", "*")',
      '      $ctx.Response.AddHeader("Access-Control-Allow-Methods", "GET, OPTIONS")',
      '      if ($ctx.Request.HttpMethod -eq "OPTIONS") { $ctx.Response.StatusCode = 204; $ctx.Response.Close(); continue }',
      '      $payload = (@{ ok = $true; adbPath = $script:AdbPath } | ConvertTo-Json -Compress)',
      '      $b = [System.Text.Encoding]::UTF8.GetBytes($payload)',
      '      $ctx.Response.ContentType = "application/json"',
      '      $ctx.Response.OutputStream.Write($b, 0, $b.Length)',
      '      $ctx.Response.Close()',
      '      continue',
      '    }',
      '    $wsCtx = $ctx.AcceptWebSocketAsync($null).GetAwaiter().GetResult()',
      '    $ws = $wsCtx.WebSocket',
      '    $streams = @{}',
      '    $recvBuf = New-Object byte[] 65536',
      '    $ms = New-Object System.IO.MemoryStream',
      '    $recvTask = $ws.ReceiveAsync((New-Object System.ArraySegment[byte]($recvBuf, 0, $recvBuf.Length)), [System.Threading.CancellationToken]::None)',
      '    Write-Host "[WS] Web Lab conectado." -ForegroundColor Green',
      '    try {',
      '      while ($ws.State -eq [System.Net.WebSockets.WebSocketState]::Open) {',
      '        foreach ($sid in @($streams.Keys)) {',
      '          $st = $streams[$sid]',
      '          $d1 = Read-FileDelta -Path $st.outPath -Offset $st.outOffset',
      '          $st.outOffset = $d1.offset',
      '          if ($d1.text) { Send-WsText $ws (@{ type = "stream_data"; streamId = $sid; chunk = $d1.text } | ConvertTo-Json -Compress) }',
      '          $d2 = Read-FileDelta -Path $st.errPath -Offset $st.errOffset',
      '          $st.errOffset = $d2.offset',
      '          if ($d2.text) { Send-WsText $ws (@{ type = "stream_err"; streamId = $sid; chunk = $d2.text } | ConvertTo-Json -Compress) }',
      '        }',
      '        if (-not $recvTask.IsCompleted) { Start-Sleep -Milliseconds 60; continue }',
      '        $res = $recvTask.GetAwaiter().GetResult()',
      '        if ($res.MessageType -eq [System.Net.WebSockets.WebSocketMessageType]::Close) { break }',
      '        $ms.Write($recvBuf, 0, $res.Count)',
      '        if (-not $res.EndOfMessage) {',
      '          $recvTask = $ws.ReceiveAsync((New-Object System.ArraySegment[byte]($recvBuf, 0, $recvBuf.Length)), [System.Threading.CancellationToken]::None)',
      '          continue',
      '        }',
      '        $raw = [System.Text.Encoding]::UTF8.GetString($ms.ToArray())',
      '        $ms.SetLength(0)',
      '        $recvTask = $ws.ReceiveAsync((New-Object System.ArraySegment[byte]($recvBuf, 0, $recvBuf.Length)), [System.Threading.CancellationToken]::None)',
      '        $msg = $raw | ConvertFrom-Json',
      '        $reqId = $msg.id',
      '        try {',
      '          switch ($msg.type) {',
      '            "ping" {',
      '              $probeLocal = Join-Path $env:LOCALAPPDATA "ProjectivyBridgeLab\\Recursos\\BridgeLabProbe.apk"',
      '              Send-WsText $ws (@{ id = $reqId; ok = $true; adbPath = $script:AdbPath; localProbeExists = (Test-Path -LiteralPath $probeLocal) } | ConvertTo-Json -Compress)',
      '            }',
      '            "download_adb" {',
      '              $target = Join-Path $env:LOCALAPPDATA "ProjectivyBridgeLab\\platform-tools"',
      '              New-Item -ItemType Directory -Path $target -Force | Out-Null',
      '              $zip = Join-Path $env:TEMP "platform-tools-latest-windows.zip"',
      '              [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12',
      '              Invoke-WebRequest -Uri "https://dl.google.com/android/repository/platform-tools-latest-windows.zip" -OutFile $zip -UseBasicParsing',
      '              $ext = Join-Path $env:TEMP ("pbl-adb-" + [guid]::NewGuid().ToString("N"))',
      '              [System.IO.Compression.ZipFile]::ExtractToDirectory($zip, $ext)',
      '              if (Test-Path $target) { Remove-Item $target -Recurse -Force }',
      '              Copy-Item (Join-Path $ext "platform-tools") $target -Recurse -Force',
      '              $script:AdbPath = Join-Path $target "adb.exe"',
      '              Remove-Item $zip -Force -ErrorAction SilentlyContinue',
      '              Remove-Item $ext -Recurse -Force -ErrorAction SilentlyContinue',
      '              Send-WsText $ws (@{ id = $reqId; ok = $true; adbPath = $script:AdbPath } | ConvertTo-Json -Compress)',
      '            }',
      '            "list_devices" {',
      '              $r = Invoke-Adb -Args @("devices", "-l") -TimeoutSec 10',
      '              $devs = @()',
      '              foreach ($line in ($r.text -split "`r?`n")) {',
      '                if ($line -match "^\\s*(\\S+)\\s+(device|unauthorized|offline)(.*)$") {',
      '                  $devs += @{ serial = $matches[1]; state = $matches[2]; detail = $matches[3].Trim() }',
      '                }',
      '              }',
      '              Send-WsText $ws (@{ id = $reqId; ok = $true; devices = $devs; adbPath = $script:AdbPath } | ConvertTo-Json -Compress)',
      '            }',
      '            "connect_wifi" {',
      '              $r = Invoke-Adb -Args @("connect", [string]$msg.address) -TimeoutSec 20',
      '              Send-WsText $ws (@{ id = $reqId; ok = $true; output = $r.text.Trim() } | ConvertTo-Json -Compress)',
      '            }',
      '            "shell" {',
      '              $r = Invoke-Adb -Serial ([string]$msg.serial) -Args @("shell", [string]$msg.cmd) -TimeoutSec 35',
      '              Send-WsText $ws (@{ id = $reqId; ok = $true; output = $r.text; exitCode = $r.exitCode } | ConvertTo-Json -Compress)',
      '            }',
      '            "pull_text" {',
      '              $tmp = Join-Path $env:TEMP ("pbl-pull-" + [guid]::NewGuid().ToString("N") + ".txt")',
      '              $r = Invoke-Adb -Serial ([string]$msg.serial) -Args @("pull", [string]$msg.remotePath, $tmp) -TimeoutSec 30',
      '              $txt = ""',
      '              $found = Test-Path -LiteralPath $tmp',
      '              if ($found) { $txt = [System.IO.File]::ReadAllText($tmp, [System.Text.Encoding]::UTF8); Remove-Item $tmp -Force -ErrorAction SilentlyContinue }',
      '              Send-WsText $ws (@{ id = $reqId; ok = $true; found = $found; text = $txt; output = $r.text } | ConvertTo-Json -Compress)',
      '            }',
      '            "install_apk" {',
      '              $apkPath = $null',
      '              if ($msg.useLocalProbe) {',
      '                $apkPath = Join-Path $env:LOCALAPPDATA "ProjectivyBridgeLab\\Recursos\\BridgeLabProbe.apk"',
      '              } else {',
      '                $apkPath = Join-Path $env:TEMP ("pbl-apk-" + [guid]::NewGuid().ToString("N") + ".apk")',
      '                [System.IO.File]::WriteAllBytes($apkPath, [Convert]::FromBase64String([string]$msg.base64))',
      '              }',
      '              $r = Invoke-Adb -Serial ([string]$msg.serial) -Args @("install", "-r", $apkPath) -TimeoutSec 120',
      '              if (-not $msg.useLocalProbe -and (Test-Path $apkPath)) { Remove-Item $apkPath -Force -ErrorAction SilentlyContinue }',
      '              Send-WsText $ws (@{ id = $reqId; ok = ($r.exitCode -eq 0 -and $r.text -match "Success"); output = $r.text.Trim() } | ConvertTo-Json -Compress)',
      '            }',
      '            "stream_start" {',
      '              if (-not $script:AdbPath) { $script:AdbPath = Find-AdbPath }',
      '              $sid = [string]$msg.streamId',
      '              $dir = Join-Path $env:TEMP ("pbl-stream-" + $sid)',
      '              New-Item -ItemType Directory -Path $dir -Force | Out-Null',
      '              $outP = Join-Path $dir "out.txt"',
      '              $errP = Join-Path $dir "err.txt"',
      '              $argList = @("-s", [string]$msg.serial)',
      '              foreach ($a in $msg.args) { if ($a -match \'[\\s"]\') { $argList += (\'"\' + $a.Replace(\'"\', \'\\"\') + \'"\') } else { $argList += $a } }',
      '              $proc = Start-Process -FilePath $script:AdbPath -ArgumentList ($argList -join " ") -PassThru -WindowStyle Hidden -RedirectStandardOutput $outP -RedirectStandardError $errP',
      '              $streams[$sid] = @{ proc = $proc; dir = $dir; outPath = $outP; errPath = $errP; outOffset = [long]0; errOffset = [long]0 }',
      '              Send-WsText $ws (@{ id = $reqId; ok = $true } | ConvertTo-Json -Compress)',
      '            }',
      '            "stream_stop" {',
      '              $sid = [string]$msg.streamId',
      '              if ($streams.ContainsKey($sid)) {',
      '                $st = $streams[$sid]',
      '                try { if (-not $st.proc.HasExited) { $st.proc.Kill(); [void]$st.proc.WaitForExit(2000) } } catch {}',
      '                $d1 = Read-FileDelta -Path $st.outPath -Offset $st.outOffset',
      '                $d2 = Read-FileDelta -Path $st.errPath -Offset $st.errOffset',
      '                if ($d1.text) { Send-WsText $ws (@{ type = "stream_data"; streamId = $sid; chunk = $d1.text } | ConvertTo-Json -Compress) }',
      '                if ($d2.text) { Send-WsText $ws (@{ type = "stream_err"; streamId = $sid; chunk = $d2.text } | ConvertTo-Json -Compress) }',
      '                Remove-Item $st.dir -Recurse -Force -ErrorAction SilentlyContinue',
      '                $streams.Remove($sid)',
      '              }',
      '              Send-WsText $ws (@{ id = $reqId; ok = $true } | ConvertTo-Json -Compress)',
      '            }',
      '            default { Send-WsText $ws (@{ id = $reqId; ok = $false; error = "Comando desconhecido" } | ConvertTo-Json -Compress) }',
      '          }',
      '        } catch {',
      '          Send-WsText $ws (@{ id = $reqId; ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress)',
      '        }',
      '      }',
      '    } finally {',
      '      foreach ($sid in @($streams.Keys)) {',
      '        $st = $streams[$sid]',
      '        try { if (-not $st.proc.HasExited) { $st.proc.Kill() } } catch {}',
      '        Remove-Item $st.dir -Recurse -Force -ErrorAction SilentlyContinue',
      '      }',
      '      try { $ws.Dispose() } catch {}',
      '      Write-Host "[WS] Web Lab desconectado." -ForegroundColor Gray',
      '    }',
      '  }',
      '} finally { $listener.Stop() }',
    ].join('\r\n');
    res.setHeader('Content-Type', 'application/octet-stream; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="Ponte-WiFi-ADB.bat"');
    res.send(Buffer.from(batLines, 'utf8'));
  });

  app.get('/api/docs', (_req, res) => {
    const docs = [
      { id: 'readme', title: 'Visão Geral (README.md)', path: 'README.md', content: readFileSafe('README.md') },
      {
        id: 'plano',
        title: 'Plano de Testes (PLANO-DE-TESTES.md)',
        path: 'docs/PLANO-DE-TESTES.md',
        content: readFileSafe('docs/PLANO-DE-TESTES.md'),
      },
      {
        id: 'arquitetura',
        title: 'Arquitetura Híbrida (ARQUITETURA-HIBRIDA.md)',
        path: 'docs/ARQUITETURA-HIBRIDA.md',
        content: readFileSafe('docs/ARQUITETURA-HIBRIDA.md'),
      },
      {
        id: 'validacao',
        title: 'Validação e Limitações (VALIDACAO-E-LIMITACOES.md)',
        path: 'docs/VALIDACAO-E-LIMITACOES.md',
        content: readFileSafe('docs/VALIDACAO-E-LIMITACOES.md'),
      },
      {
        id: 'changelog',
        title: 'Histórico de Versões (CHANGELOG.md)',
        path: 'CHANGELOG.md',
        content: readFileSafe('CHANGELOG.md'),
      },
    ];
    res.json(docs);
  });

  app.get('/api/sonda-sources', (_req, res) => {
    const specs = [
      { name: 'MainActivity.java', path: 'Sonda/app/src/main/java/com/projectivybridge/labprobe/MainActivity.java', language: 'java' },
      { name: 'ProbeService.java', path: 'Sonda/app/src/main/java/com/projectivybridge/labprobe/ProbeService.java', language: 'java' },
      {
        name: 'ProbeAccessibilityService.java',
        path: 'Sonda/app/src/main/java/com/projectivybridge/labprobe/ProbeAccessibilityService.java',
        language: 'java',
      },
      { name: 'ProbeLog.java', path: 'Sonda/app/src/main/java/com/projectivybridge/labprobe/ProbeLog.java', language: 'java' },
      { name: 'AndroidManifest.xml', path: 'Sonda/app/src/main/AndroidManifest.xml', language: 'xml' },
      { name: 'probe_accessibility.xml', path: 'Sonda/app/src/main/res/xml/probe_accessibility.xml', language: 'xml' },
      { name: 'app/build.gradle', path: 'Sonda/app/build.gradle', language: 'gradle' },
    ];
    res.json(specs.map((s) => ({ ...s, content: readFileSafe(s.path) })));
  });

  app.get('/api/compare', (_req, res) => {
    try {
      const { response } = buildComparisonData();
      res.json(response);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erro ao comparar referências.' });
    }
  });

  app.get('/api/compare/diff', (req, res) => {
    try {
      const relPath = String(req.query.path || '');
      if (!relPath) {
        res.status(400).json({ error: 'Parâmetro path obrigatório.' });
        return;
      }
      const { mapA, mapB } = buildComparisonData();
      const bufA = mapA.get(relPath);
      const bufB = mapB.get(relPath);
      if (!bufA && !bufB) {
        res.status(404).json({ error: 'Arquivo não encontrado nos ZIPs de referência.' });
        return;
      }
      const contentA = bufA ? bufA.toString('utf-8') : '';
      const contentB = bufB ? bufB.toString('utf-8') : '';
      const status = !bufA ? 'ADICIONADO' : !bufB ? 'REMOVIDO' : sha256(bufA) !== sha256(bufB) ? 'ALTERADO' : 'IGUAL';
      const patch = createTwoFilesPatch(`2.8.2/${relPath}`, `2.9.0/${relPath}`, contentA, contentB);
      res.json({ relPath, status, patch, contentA, contentB });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erro ao gerar diff.' });
    }
  });

  app.get('/api/sample-session', (_req, res) => {
    res.json(analyzeSessionInputs(getSampleFixtureInputs()));
  });

  app.post('/api/analyze-session', (req, res) => {
    try {
      const body = req.body || {};
      if (typeof body.zipBase64 === 'string' && body.zipBase64.length > 0) {
        const buf = Buffer.from(body.zipBase64, 'base64');
        const zip = new AdmZip(buf);
        const entries = zip.getEntries().filter((e) => !e.isDirectory);
        const byName = new Map<string, string>();
        const discovered: string[] = [];
        for (const e of entries) {
          const base = path.basename(e.entryName);
          discovered.push(e.entryName);
          if (
            [
              'getevent-live.txt',
              'getevent-stderr.txt',
              'logcat-live.txt',
              'logcat-stderr.txt',
              'focus-live.txt',
              'input-keylayout-hits-pre.txt',
              'input-keylayout-hits-now.txt',
              'probe-internal.jsonl',
              'clock-sync.jsonl',
              'event-markers.jsonl',
              'session-info.txt',
            ].includes(base)
          ) {
            byName.set(base, e.getData().toString('utf-8'));
          }
        }
        const result = analyzeSessionInputs({
          sessionName: body.sessionName || 'Sessão ZIP importada',
          getevent: byName.get('getevent-live.txt'),
          geteventErr: byName.get('getevent-stderr.txt'),
          logcat: byName.get('logcat-live.txt'),
          logcatErr: byName.get('logcat-stderr.txt'),
          focusLive: byName.get('focus-live.txt'),
          keylayoutHits: byName.get('input-keylayout-hits-pre.txt') || byName.get('input-keylayout-hits-now.txt'),
          probeJsonl: byName.get('probe-internal.jsonl'),
          clockSyncJsonl: byName.get('clock-sync.jsonl'),
          eventMarkersJsonl: byName.get('event-markers.jsonl'),
          sessionInfo: byName.get('session-info.txt'),
          discoveredFiles: discovered,
        });
        res.json(result);
        return;
      }

      const result = analyzeSessionInputs({
        sessionName: body.sessionName || 'Sessão manual',
        getevent: body.getevent,
        geteventErr: body.geteventErr,
        logcat: body.logcat,
        logcatErr: body.logcatErr,
        focusLive: body.focusLive,
        keylayoutHits: body.keylayoutHits,
        probeJsonl: body.probeJsonl,
        clockSyncJsonl: body.clockSyncJsonl,
        eventMarkersJsonl: body.eventMarkersJsonl,
        discoveredFiles: body.discoveredFiles || [],
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Falha ao processar sessão.' });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.join(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ProjectivyBridge Lab running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
