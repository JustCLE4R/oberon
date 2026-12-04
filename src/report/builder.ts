import { type AtlasIncident, type AtlasStatusResponse } from '../atlas/types.js';
import { formatBytes, formatDurationSeconds } from '../core/duration.js';
import { type DockerEvent, parseContainerStats } from '../docker/types.js';
import { type DiskUsageEntry } from '../host/disk.js';
import { type AuditEntry } from '../storage/audit.js';

export type ReportPeriod = '24h' | '7d';

export interface ContainerMemStat {
  name: string;
  memoryUsedBytes: number;
}

export interface ReportBuilderInput {
  period: ReportPeriod;
  nowMs: number;
  atlasStatus: AtlasStatusResponse | null;
  atlasIncidents: AtlasIncident[] | null;
  auditEntries: AuditEntry[];
  dockerEvents: DockerEvent[] | null;
  disks: DiskUsageEntry[];
  previousDiskSnapshot: Record<string, number> | null;
  topMemoryContainers: ContainerMemStat[] | null;
  diskWarnPercent: number;
}

export interface BuiltReport {
  title: string;
  sections: Array<{ name: string; value: string }>;
  missingParts: string[];
  nextDiskSnapshot: Record<string, number>;
  hasAlerts: boolean;
}

export function buildSummaryReport(input: ReportBuilderInput): BuiltReport {
  const missingParts: string[] = [];
  const sections: Array<{ name: string; value: string }> = [];
  const periodLabel = input.period === '7d' ? 'Last 7 days' : 'Last 24 hours';
  let hasAlerts = false;

  // 1. Overall uptime & worst monitor
  if (input.atlasStatus) {
    const monitors = input.atlasStatus.monitors;
    const uptimes = monitors
      .map((m) => ({
        name: m.name,
        uptime: input.period === '7d' ? (m.uptime7d ?? m.uptime24h) : m.uptime24h,
        status: m.status,
      }))
      .filter((m): m is { name: string; uptime: number; status: typeof m.status } =>
        typeof m.uptime === 'number',
      );

    if (uptimes.length > 0) {
      const avg = uptimes.reduce((sum, m) => sum + m.uptime, 0) / uptimes.length;
      const worst = [...uptimes].sort((a, b) => a.uptime - b.uptime)[0]!;
      const downCount = monitors.filter((m) => m.status === 'down').length;
      if (downCount > 0) hasAlerts = true;
      sections.push({
        name: 'Uptime',
        value: `Overall average: **${avg.toFixed(2)}%** (${monitors.length} monitors, ${downCount} currently down)\nWorst monitor: **${worst.name}** (${worst.uptime.toFixed(2)}%)`,
      });
    } else {
      sections.push({
        name: 'Uptime',
        value: `Overall state: **${input.atlasStatus.overall}** (${monitors.length} monitors, no uptime percentages reported)`,
      });
    }
  } else {
    missingParts.push('Atlas status (unreachable)');
  }

  // 2. Incidents
  if (input.atlasIncidents) {
    if (input.atlasIncidents.length === 0) {
      sections.push({ name: 'Incidents', value: 'None recorded in this period.' });
    } else {
      const ongoing = input.atlasIncidents.filter((i) => !i.endedAt);
      if (ongoing.length > 0) hasAlerts = true;
      const longest = [...input.atlasIncidents].sort(
        (a, b) => (b.durationSeconds ?? 0) - (a.durationSeconds ?? 0),
      )[0]!;
      const longestDur = longest.durationSeconds
        ? formatDurationSeconds(longest.durationSeconds)
        : 'ongoing';
      sections.push({
        name: 'Incidents',
        value: [
          `Total: **${input.atlasIncidents.length}**`,
          `Longest: **${longest.monitorName ?? longest.monitorId}** (${longestDur})`,
          ongoing.length > 0
            ? `Ongoing: **${ongoing.map((i) => i.monitorName ?? i.monitorId).join(', ')}**`
            : 'Ongoing: none',
        ].join(' · '),
      });
    }
  } else {
    missingParts.push('Atlas incidents (unreachable)');
  }

  // 3. Actions taken through Oberon
  const actionCommands = new Set([
    'app.restart',
    'app.start',
    'app.stop',
    'host.prune',
    'oberon.lockdown',
    'oberon.unlock',
  ]);
  const relevantActions = input.auditEntries.filter((e) => actionCommands.has(e.command));
  if (relevantActions.length === 0) {
    sections.push({ name: 'Oberon Actions', value: 'No mutating actions recorded.' });
  } else {
    const lines = relevantActions.slice(0, 8).map((e) => {
      const target = e.appId ? ` \`${e.appId}\`` : '';
      return `• \`${e.command}\`${target} by ${e.userTag} → **${e.result}**`;
    });
    if (relevantActions.length > 8) {
      lines.push(`…and ${relevantActions.length - 8} more`);
    }
    sections.push({ name: 'Oberon Actions', value: lines.join('\n') });
  }

  // 4. Spontaneous container restarts (non-zero die or restart events outside Oberon action windows)
  if (input.dockerEvents) {
    const oberonRestartWindows = relevantActions
      .filter((e) => e.command === 'app.restart' || e.command === 'app.start')
      .map((e) => ({ start: Math.floor(e.timestamp / 1000) - 10, end: Math.floor(e.timestamp / 1000) + 120 }));

    const spontaneousCounts = new Map<string, number>();
    for (const ev of input.dockerEvents) {
      const action = (ev.Action || ev.status || '').toLowerCase();
      if (action !== 'die' && action !== 'oom') continue;
      const name = ev.Actor?.Attributes?.name;
      if (!name) continue;
      const exitCode = ev.Actor?.Attributes?.exitCode;
      if (action === 'die' && exitCode === '0') continue;

      const duringOberon = oberonRestartWindows.some(
        (w) => ev.time >= w.start && ev.time <= w.end,
      );
      if (duringOberon) continue;

      spontaneousCounts.set(name, (spontaneousCounts.get(name) ?? 0) + 1);
    }

    if (spontaneousCounts.size === 0) {
      sections.push({ name: 'Spontaneous Restarts', value: 'None detected.' });
    } else {
      hasAlerts = true;
      const lines = [...spontaneousCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([name, count]) => `• \`${name}\`: ${count} unexpected exit${count === 1 ? '' : 's'}`);
      sections.push({ name: 'Spontaneous Restarts', value: lines.join('\n') });
    }
  } else {
    missingParts.push('Docker events (proxy unreachable)');
  }

  // 5. Disk use with delta
  const nextDiskSnapshot: Record<string, number> = {};
  if (input.disks.length > 0) {
    const lines = input.disks.map((d) => {
      const pct = Number(d.usedPercent.toFixed(1));
      nextDiskSnapshot[d.displayPath] = pct;
      const prev = input.previousDiskSnapshot?.[d.displayPath];
      const deltaStr =
        typeof prev === 'number'
          ? ` (${pct - prev >= 0 ? '+' : ''}${(pct - prev).toFixed(1)}% vs prev)`
          : '';
      const warn = d.usedPercent >= input.diskWarnPercent ? ' ⚠️' : '';
      if (d.usedPercent >= input.diskWarnPercent) hasAlerts = true;
      return `• \`${d.displayPath}\`: **${pct}%** (${formatBytes(d.usedBytes)} / ${formatBytes(d.totalBytes)})${deltaStr}${warn}`;
    });
    sections.push({ name: 'Disk Usage', value: lines.join('\n') });
  } else {
    missingParts.push('Disk stats (no watched paths mounted)');
  }

  // 6. Top 3 containers by memory
  if (input.topMemoryContainers) {
    if (input.topMemoryContainers.length === 0) {
      sections.push({ name: 'Top Memory Containers', value: 'No running containers.' });
    } else {
      const top3 = [...input.topMemoryContainers]
        .sort((a, b) => b.memoryUsedBytes - a.memoryUsedBytes)
        .slice(0, 3)
        .map((c, idx) => `${idx + 1}. \`${c.name}\` — ${formatBytes(c.memoryUsedBytes)}`);
      sections.push({ name: 'Top Memory Containers', value: top3.join('\n') });
    }
  } else {
    missingParts.push('Container memory stats (proxy unreachable)');
  }

  if (missingParts.length > 0) {
    sections.push({
      name: 'Missing Sections',
      value: missingParts.map((m) => `• ${m}`).join('\n'),
    });
  }

  return {
    title: `📊 Oberon Summary · ${periodLabel}`,
    sections,
    missingParts,
    nextDiskSnapshot,
    hasAlerts,
  };
}

export function extractContainerMemUsage(rawStats: Parameters<typeof parseContainerStats>[0]): number {
  return parseContainerStats(rawStats).memoryUsedBytes;
}
