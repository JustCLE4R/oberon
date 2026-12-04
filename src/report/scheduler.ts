import { EmbedBuilder, type Client } from 'discord.js';
import { type Logger } from 'pino';
import { type AtlasClient } from '../atlas/client.js';
import { type EnvConfig } from '../config/env.js';
import { type DockerProxyClient } from '../docker/client.js';
import { parseContainerStats } from '../docker/types.js';
import { readDiskUsage } from '../host/disk.js';
import { type AuditStore } from '../storage/audit.js';
import { type StateStore } from '../storage/state.js';
import {
  type BuiltReport,
  type ContainerMemStat,
  type ReportPeriod,
  buildSummaryReport,
} from './builder.js';

const DISK_SNAPSHOT_KEY = 'report_last_disk_snapshot';
const LAST_DAILY_DATE_KEY = 'report_last_daily_date';

function getTimePartsInZone(now: Date, timeZone: string): { dateKey: string; hhmm: string } {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return {
    dateKey: `${get('year')}-${get('month')}-${get('day')}`,
    hhmm: `${hour}:${get('minute')}`,
  };
}

export async function generateReport(
  period: ReportPeriod,
  env: EnvConfig,
  atlas: AtlasClient,
  docker: DockerProxyClient,
  audit: AuditStore,
  state: StateStore,
): Promise<BuiltReport> {
  const nowMs = Date.now();
  const hours = period === '7d' ? 168 : 24;
  const days = period === '7d' ? 7 : 1;
  const sinceMs = nowMs - hours * 3_600_000;
  const nowSec = Math.floor(nowMs / 1000);
  const sinceSec = nowSec - hours * 3600;

  const [atlasStatus, atlasIncidents, dockerEvents, disks, topMemoryContainers] =
    await Promise.all([
      atlas.getStatus().catch(() => null),
      atlas.getIncidents(days).catch(() => null),
      docker.getEvents(sinceSec, nowSec).catch(() => null),
      readDiskUsage(env.DISK_WATCH_PATHS),
      (async (): Promise<ContainerMemStat[] | null> => {
        try {
          const containers = await docker.listContainers(false);
          const stats = await Promise.all(
            containers.slice(0, 25).map(async (c) => {
              const name = (c.Names[0] ?? c.Id.slice(0, 12)).replace(/^\//, '');
              try {
                const raw = await docker.getContainerStats(name);
                return { name, memoryUsedBytes: parseContainerStats(raw).memoryUsedBytes };
              } catch {
                return null;
              }
            }),
          );
          return stats.filter((s): s is ContainerMemStat => s !== null);
        } catch {
          return null;
        }
      })(),
    ]);

  const auditEntries = audit.query({ limit: 50, sinceMs });
  const previousDiskSnapshot = state.getJsonState<Record<string, number>>(DISK_SNAPSHOT_KEY);

  const report = buildSummaryReport({
    period,
    nowMs,
    atlasStatus,
    atlasIncidents,
    auditEntries,
    dockerEvents,
    disks,
    previousDiskSnapshot,
    topMemoryContainers,
    diskWarnPercent: env.DISK_WARN_PERCENT,
  });

  if (Object.keys(report.nextDiskSnapshot).length > 0) {
    state.setJsonState(DISK_SNAPSHOT_KEY, report.nextDiskSnapshot);
  }

  return report;
}

export function renderReportEmbed(report: BuiltReport, atlasPublicUrl: string): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setTitle(report.title)
    .setColor(report.hasAlerts ? 0xeab308 : 0x22c55e)
    .setURL(atlasPublicUrl)
    .setTimestamp(new Date());

  for (const section of report.sections) {
    embed.addFields({
      name: section.name,
      value: section.value.slice(0, 1024),
      inline: false,
    });
  }

  embed.setFooter({ text: 'Oberon · part of yudistira.dev' });
  return embed;
}

export class DailyReportScheduler {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly getEnv: () => EnvConfig,
    private readonly client: Client,
    private readonly atlas: AtlasClient,
    private readonly docker: DockerProxyClient,
    private readonly audit: AuditStore,
    private readonly state: StateStore,
    private readonly logger: Logger,
  ) {}

  public start(): void {
    const env = this.getEnv();
    if (!env.REPORT_ENABLED || !env.REPORT_CHANNEL_ID) {
      this.logger.info('Daily report scheduler disabled');
      return;
    }

    this.timer = setInterval(() => {
      void this.tick();
    }, 30_000);
    this.timer.unref();
    this.logger.info(
      { time: env.REPORT_TIME, timezone: env.REPORT_TIMEZONE },
      'Daily report scheduler started',
    );
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public async tick(now: Date = new Date()): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const env = this.getEnv();
      if (!env.REPORT_ENABLED || !env.REPORT_CHANNEL_ID) return;

      const { dateKey, hhmm } = getTimePartsInZone(now, env.REPORT_TIMEZONE);
      if (hhmm !== env.REPORT_TIME) return;

      const lastSent = this.state.getJsonState<string>(LAST_DAILY_DATE_KEY);
      if (lastSent === dateKey) return;

      const report = await generateReport('24h', env, this.atlas, this.docker, this.audit, this.state);
      // Skip quietly if Atlas couldn't be reached at all (per design section 8)
      if (report.missingParts.some((p) => p.startsWith('Atlas status'))) {
        this.logger.warn('Daily report skipped because Atlas was unreachable');
        this.state.setJsonState(LAST_DAILY_DATE_KEY, dateKey);
        return;
      }

      const channel = await this.client.channels.fetch(env.REPORT_CHANNEL_ID);
      if (!channel || !channel.isTextBased() || !('send' in channel)) {
        this.logger.warn({ channelId: env.REPORT_CHANNEL_ID }, 'Report channel not sendable');
        return;
      }

      const embed = renderReportEmbed(report, env.ATLAS_PUBLIC_URL);
      await channel.send({ embeds: [embed] });
      this.state.setJsonState(LAST_DAILY_DATE_KEY, dateKey);
    } catch (err) {
      this.logger.warn({ err }, 'Daily report tick failed');
    } finally {
      this.running = false;
    }
  }
}
