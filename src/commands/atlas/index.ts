import { EmbedBuilder, type AutocompleteInteraction, type ChatInputCommandInteraction } from 'discord.js';
import { AtlasError } from '../../atlas/client.js';
import { type AtlasMonitorSummary } from '../../atlas/types.js';
import { orderAutocompleteChoices, type HealthState } from '../../core/autocomplete-order.js';
import { formatDurationSeconds, renderSparkline } from '../../core/duration.js';
import {
  ATLAS_COLORS,
  buildErrorEmbed,
  discordTimestamp,
  statusDotAndWord,
} from '../../discord/embeds.js';
import { type CommandModule } from '../../discord/router.js';
import { type OberonContext } from '../context.js';

function mapAtlasState(status: string): HealthState {
  if (status === 'down') return 'down';
  if (status === 'degraded') return 'degraded';
  if (status === 'up') return 'up';
  return 'unknown';
}

function getUptimeForRange(monitor: AtlasMonitorSummary, range: string): number | null | undefined {
  switch (range) {
    case '7d':
      return monitor.uptime7d;
    case '30d':
      return monitor.uptime30d;
    case '90d':
      return monitor.uptime90d;
    default:
      return monitor.uptime24h;
  }
}

async function handleStatus(ctx: OberonContext, interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply();
  const groupFilter = interaction.options.getString('group')?.trim().toLowerCase();
  const status = await ctx.atlas.getStatus();
  const env = ctx.getEnv();

  let monitors = [...status.monitors];
  if (groupFilter) {
    monitors = monitors.filter((m) => m.group.toLowerCase() === groupFilter);
  }

  // Sort down first, then degraded, then up/other, then alphabetical
  const prio = (s: string): number => (s === 'down' ? 0 : s === 'degraded' ? 1 : s === 'up' ? 2 : 3);
  monitors.sort((a, b) => prio(a.status) - prio(b.status) || a.name.localeCompare(b.name));

  const overall = statusDotAndWord(status.overall);
  const embed = new EmbedBuilder()
    .setTitle(`${overall.dot} Atlas Status · ${overall.word}`)
    .setURL(env.ATLAS_PUBLIC_URL)
    .setColor(overall.color)
    .setTimestamp(new Date())
    .setFooter({ text: 'Oberon · part of yudistira.dev' });

  if (monitors.length === 0) {
    embed.setDescription('No monitors matched.');
    await interaction.editReply({ embeds: [embed] });
    return;
  }

  // Group monitors; keep groups with down monitors first
  const byGroup = new Map<string, AtlasMonitorSummary[]>();
  for (const m of monitors) {
    const list = byGroup.get(m.group) ?? [];
    list.push(m);
    byGroup.set(m.group, list);
  }

  const orderedGroups = [...byGroup.entries()].sort((a, b) => {
    const aMin = Math.min(...a[1].map((m) => prio(m.status)));
    const bMin = Math.min(...b[1].map((m) => prio(m.status)));
    return aMin - bMin || a[0].localeCompare(b[0]);
  });

  for (const [groupName, items] of orderedGroups.slice(0, 20)) {
    const lines = items.map((m) => {
      const badge = statusDotAndWord(m.status);
      const upStr = typeof m.uptime24h === 'number' ? `${m.uptime24h.toFixed(2)}%` : '—';
      const latStr = typeof m.latencyMs === 'number' ? `${Math.round(m.latencyMs)}ms` : '—';
      const sinceStr = m.since ? `since ${discordTimestamp(m.since, 'R')}` : '';
      return `${badge.dot} **${m.name}** (${badge.word}) · ${upStr} · ${latStr} ${sinceStr}`.trim();
    });
    embed.addFields({
      name: groupName,
      value: lines.join('\n').slice(0, 1024),
      inline: false,
    });
  }

  await interaction.editReply({ embeds: [embed] });
}

async function handleMonitor(ctx: OberonContext, interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply();
  const monitorId = interaction.options.getString('monitor', true);
  const env = ctx.getEnv();

  const [statusResp, historyResp] = await Promise.all([
    ctx.atlas.getStatus(),
    ctx.atlas.getMonitorHistory(monitorId, '24h').catch(() => null),
  ]);

  const summary =
    historyResp?.monitor ??
    statusResp.monitors.find(
      (m) => m.id === monitorId || m.name.toLowerCase() === monitorId.toLowerCase(),
    );

  if (!summary) {
    await interaction.editReply({ embeds: [buildErrorEmbed(`Monitor \`${monitorId}\` not found.`)] });
    return;
  }

  const badge = statusDotAndWord(summary.status);
  const latencies = (historyResp?.points ?? [])
    .map((p) => p.latencyMs)
    .filter((v): v is number => typeof v === 'number');
  const spark = renderSparkline(latencies.slice(-24));

  const incidents =
    historyResp?.incidents && historyResp.incidents.length > 0
      ? historyResp.incidents
      : await ctx.atlas.getIncidents(30, summary.id).catch(() => []);

  const embed = new EmbedBuilder()
    .setTitle(`${badge.dot} ${summary.name} · ${badge.word}`)
    .setURL(env.ATLAS_PUBLIC_URL)
    .setColor(badge.color)
    .addFields(
      {
        name: 'Uptime',
        value: [
          `24h: **${summary.uptime24h !== undefined && summary.uptime24h !== null ? `${summary.uptime24h.toFixed(2)}%` : '—'}**`,
          `7d: **${summary.uptime7d !== undefined && summary.uptime7d !== null ? `${summary.uptime7d.toFixed(2)}%` : '—'}**`,
          `30d: **${summary.uptime30d !== undefined && summary.uptime30d !== null ? `${summary.uptime30d.toFixed(2)}%` : '—'}**`,
          `90d: **${summary.uptime90d !== undefined && summary.uptime90d !== null ? `${summary.uptime90d.toFixed(2)}%` : '—'}**`,
        ].join(' · '),
        inline: false,
      },
      {
        name: 'Latency',
        value: `Now: **${summary.latencyMs ?? '—'}ms** · p95: **${summary.p95LatencyMs ?? '—'}ms**\n24h: \`${spark}\``,
        inline: false,
      },
      {
        name: 'Last 3 Incidents',
        value:
          incidents.length === 0
            ? 'No recent incidents.'
            : incidents
                .slice(0, 3)
                .map((inc) => {
                  const dur = inc.durationSeconds ? formatDurationSeconds(inc.durationSeconds) : 'ongoing';
                  const err = inc.error ? ` — ${inc.error.slice(0, 80)}` : '';
                  return `• ${discordTimestamp(inc.startedAt, 'R')} (${dur})${err}`;
                })
                .join('\n'),
        inline: false,
      },
    )
    .setTimestamp(new Date())
    .setFooter({ text: `Monitor ID: ${summary.id}` });

  await interaction.editReply({ embeds: [embed] });
}

async function handleUptime(ctx: OberonContext, interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply();
  const range = interaction.options.getString('range') ?? '24h';
  const group = interaction.options.getString('group')?.trim().toLowerCase();
  const status = await ctx.atlas.getStatus();

  let monitors = [...status.monitors];
  if (group) {
    monitors = monitors.filter((m) => m.group.toLowerCase() === group);
  }

  monitors.sort((a, b) => {
    const ua = getUptimeForRange(a, range) ?? -1;
    const ub = getUptimeForRange(b, range) ?? -1;
    return ua - ub;
  });

  const lines = monitors.map((m) => {
    const badge = statusDotAndWord(m.status);
    const val = getUptimeForRange(m, range);
    const pct = typeof val === 'number' ? `${val.toFixed(2)}%` : '—';
    return `${badge.dot} **${m.name}** (${badge.word}) — \`${pct}\``;
  });

  const embed = new EmbedBuilder()
    .setTitle(`📈 Atlas Uptime (${range})`)
    .setURL(ctx.getEnv().ATLAS_PUBLIC_URL)
    .setColor(ATLAS_COLORS.info)
    .setDescription(lines.length > 0 ? lines.join('\n').slice(0, 4000) : 'No monitors found.')
    .setTimestamp(new Date())
    .setFooter({ text: 'Sorted worst first · Oberon' });

  await interaction.editReply({ embeds: [embed] });
}

async function handleIncidents(ctx: OberonContext, interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply();
  const days = interaction.options.getInteger('days') ?? 7;
  const monitor = interaction.options.getString('monitor') ?? undefined;
  const incidents = await ctx.atlas.getIncidents(days, monitor);

  if (incidents.length === 0) {
    const embed = new EmbedBuilder()
      .setTitle(`🛡️ Atlas Incidents (last ${days}d)`)
      .setColor(ATLAS_COLORS.up)
      .setDescription('No incidents recorded in this window.')
      .setTimestamp(new Date());
    await interaction.editReply({ embeds: [embed] });
    return;
  }

  const pageSize = 5;
  const pages: EmbedBuilder[] = [];
  for (let i = 0; i < incidents.length; i += pageSize) {
    const slice = incidents.slice(i, i + pageSize);
    const embed = new EmbedBuilder()
      .setTitle(`🚨 Atlas Incidents (last ${days}d)`)
      .setURL(ctx.getEnv().ATLAS_PUBLIC_URL)
      .setColor(slice.some((inc) => !inc.endedAt) ? ATLAS_COLORS.down : ATLAS_COLORS.degraded)
      .setTimestamp(new Date())
      .setFooter({ text: `${incidents.length} total incidents` });

    for (const inc of slice) {
      const stateText = inc.endedAt
        ? `Ended ${discordTimestamp(inc.endedAt, 'R')}`
        : '🔴 **Ongoing**';
      const dur = inc.durationSeconds ? formatDurationSeconds(inc.durationSeconds) : 'ongoing';
      const err = inc.error ? `\nError: \`${ctx.redactor.redact(inc.error).text.slice(0, 200)}\`` : '';
      embed.addFields({
        name: inc.monitorName ?? inc.monitorId,
        value: `Started ${discordTimestamp(inc.startedAt, 'f')} (${discordTimestamp(inc.startedAt, 'R')}) · ${stateText} · Duration: ${dur}${err}`,
        inline: false,
      });
    }
    pages.push(embed);
  }

  const paginated = ctx.pagination.create(interaction.user.id, 'atlas.incidents', pages);
  await interaction.editReply({
    embeds: [paginated.embed],
    components: paginated.components,
  });
}

export const atlasCommand: CommandModule = {
  name: 'atlas',
  async execute(ctx: OberonContext, interaction: ChatInputCommandInteraction) {
    const sub = interaction.options.getSubcommand(true);
    try {
      if (sub === 'status') await handleStatus(ctx, interaction);
      else if (sub === 'monitor') await handleMonitor(ctx, interaction);
      else if (sub === 'uptime') await handleUptime(ctx, interaction);
      else if (sub === 'incidents') await handleIncidents(ctx, interaction);
    } catch (err) {
      if (err instanceof AtlasError) {
        const embed = buildErrorEmbed(err.friendlyMessage);
        if (interaction.deferred || interaction.replied) {
          await interaction.editReply({ embeds: [embed] });
        } else {
          await interaction.reply({ embeds: [embed], ephemeral: true });
        }
        return;
      }
      throw err;
    }
  },
  async autocomplete(ctx: OberonContext, interaction: AutocompleteInteraction) {
    const focused = interaction.options.getFocused(true);
    const status = await ctx.atlas.getStatus({ useCache: true }).catch(() => null);
    if (!status) {
      await interaction.respond([]);
      return;
    }

    if (focused.name === 'group') {
      const groups = new Map<string, HealthState>();
      for (const m of status.monitors) {
        const prev = groups.get(m.group) ?? 'up';
        const cur = mapAtlasState(m.status);
        const next = cur === 'down' || prev === 'down' ? 'down' : cur === 'degraded' || prev === 'degraded' ? 'degraded' : 'up';
        groups.set(m.group, next);
      }
      const items = [...groups.entries()].map(([g, state]) => ({ id: g, label: g, state }));
      await interaction.respond(orderAutocompleteChoices(items, focused.value));
      return;
    }

    if (focused.name === 'monitor') {
      const items = status.monitors.map((m) => ({
        id: m.id,
        label: `${m.name} (${m.id})`,
        state: mapAtlasState(m.status),
      }));
      await interaction.respond(orderAutocompleteChoices(items, focused.value));
    }
  },
};
