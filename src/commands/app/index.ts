import {
  AttachmentBuilder,
  type AutocompleteInteraction,
  type ButtonInteraction,
  ButtonStyle,
  type ChatInputCommandInteraction,
  EmbedBuilder,
} from 'discord.js';
import { findAppById } from '../../config/apps.js';
import { type HealthState, orderAutocompleteChoices } from '../../core/autocomplete-order.js';
import { evaluateActionCooldown } from '../../core/cooldown.js';
import { formatBytes, formatDurationSeconds, parseDurationSeconds } from '../../core/duration.js';
import { formatLogsForDiscord } from '../../core/logfilter.js';
import { buildRestartPlan } from '../../core/restart-plan.js';
import { DockerProxyError } from '../../docker/client.js';
import { parseContainerStats } from '../../docker/types.js';
import { sendConfirmationPrompt } from '../../discord/confirm.js';
import {
  ATLAS_COLORS,
  buildErrorEmbed,
  discordTimestamp,
  statusDotAndWord,
} from '../../discord/embeds.js';
import { type CommandModule } from '../../discord/router.js';
import { type OberonContext } from '../context.js';
import { type AppActionDeps, executeRestartOrStart, executeStop } from './restart-runner.js';

function makeActionDeps(ctx: OberonContext): AppActionDeps {
  return {
    getEnv: ctx.getEnv,
    getAppsConfig: ctx.getAppsConfig,
    docker: ctx.docker,
    atlas: ctx.atlas,
    stateStore: ctx.stateStore,
    auditLogger: ctx.auditLogger,
    inFlight: ctx.inFlight,
  };
}

async function handleList(ctx: OberonContext, interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply();
  const appsConfig = ctx.getAppsConfig();

  const [containersResult, atlasResult] = await Promise.all([
    ctx.docker.listContainers(true).catch(() => null),
    ctx.atlas.getStatus({ useCache: true }).catch(() => null),
  ]);

  const byName = new Map<string, { state: string; statusText: string }>();
  for (const c of containersResult ?? []) {
    for (const rawName of c.Names) {
      byName.set(rawName.replace(/^\//, ''), { state: c.State, statusText: c.Status });
    }
  }

  const rows = appsConfig.apps.map((app) => {
    const monitors = app.atlasMonitors
      .map((id) => atlasResult?.monitors.find((m) => m.id === id))
      .filter((m): m is NonNullable<typeof m> => Boolean(m));

    const hasDownMonitor = monitors.some((m) => m.status === 'down');
    const hasDegradedMonitor = monitors.some((m) => m.status === 'degraded');

    const containerStates = app.containers.map((name) => {
      const info = byName.get(name);
      if (!info) return `⚪ \`${name}\` (missing)`;
      const running = info.state === 'running';
      const unhealthy = info.statusText.toLowerCase().includes('unhealthy');
      const dot = !running ? '🔴' : unhealthy ? '🟡' : '🟢';
      return `${dot} \`${name}\` (${info.statusText || info.state})`;
    });

    const monitorLine =
      monitors.length > 0
        ? `Atlas: ${monitors
            .map((m) => {
              const b = statusDotAndWord(m.status);
              return `${b.dot} ${m.name} (${b.word})`;
            })
            .join(' · ')}`
        : 'Atlas: no linked monitors';

    const priority = hasDownMonitor ? 0 : hasDegradedMonitor ? 1 : 2;
    return {
      priority,
      name: app.name,
      id: app.id,
      value: `${containerStates.join('\n')}\n${monitorLine}`,
    };
  });

  rows.sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));

  const embed = new EmbedBuilder()
    .setTitle('📦 Managed Apps')
    .setColor(rows.some((r) => r.priority === 0) ? ATLAS_COLORS.down : ATLAS_COLORS.info)
    .setTimestamp(new Date())
    .setFooter({ text: 'Oberon · part of yudistira.dev' });

  for (const row of rows) {
    embed.addFields({
      name: `${row.name} (\`${row.id}\`)`,
      value: row.value.slice(0, 1024),
      inline: false,
    });
  }

  await interaction.editReply({ embeds: [embed] });
}

async function handleInfo(ctx: OberonContext, interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply();
  const appId = interaction.options.getString('app', true);
  const app = findAppById(ctx.getAppsConfig(), appId);
  if (!app) {
    await interaction.editReply({ embeds: [buildErrorEmbed(`Unknown app \`${appId}\`.`)] });
    return;
  }

  const atlasStatus = await ctx.atlas.getStatus({ useCache: true }).catch(() => null);
  const embed = new EmbedBuilder()
    .setTitle(`ℹ️ ${app.name} (\`${app.id}\`)`)
    .setColor(ATLAS_COLORS.info)
    .setTimestamp(new Date())
    .setFooter({ text: 'Secrets, env vars, mounts, IPs, and ports are omitted by design' });

  for (const containerName of app.containers) {
    try {
      const info = await ctx.docker.inspectContainer(containerName);
      const health = info.State.Health?.Status ?? 'none';
      const startedAt = info.State.StartedAt ? discordTimestamp(info.State.StartedAt, 'R') : '—';
      const memLimit =
        info.HostConfig?.Memory && info.HostConfig.Memory > 0
          ? formatBytes(info.HostConfig.Memory)
          : 'unlimited';
      const imageTag = info.Config?.Image ?? 'unknown';
      const shortId = info.Image.replace(/^sha256:/, '').slice(0, 12) || '—';

      embed.addFields({
        name: `Container: \`${containerName}\``,
        value: [
          `State: **${info.State.Status}** (running: ${info.State.Running ? 'yes' : 'no'})`,
          `Health: **${health}** · Restarts: **${info.RestartCount}**`,
          `Started: ${startedAt} · Mem limit: **${memLimit}**`,
          `Image: \`${imageTag}\` (\`${shortId}\`)`,
        ].join('\n'),
        inline: false,
      });
    } catch (err) {
      const msg = err instanceof DockerProxyError ? err.friendlyMessage : 'Inspect failed';
      embed.addFields({
        name: `Container: \`${containerName}\``,
        value: `❌ ${msg}`,
        inline: false,
      });
    }
  }

  if (app.atlasMonitors.length > 0) {
    const monLines = app.atlasMonitors.map((id) => {
      const m = atlasStatus?.monitors.find((x) => x.id === id);
      const b = statusDotAndWord(m?.status ?? 'unknown');
      return `${b.dot} \`${id}\` (${b.word})`;
    });
    embed.addFields({ name: 'Linked Atlas Monitors', value: monLines.join(' · '), inline: false });
  }

  if (ctx.getEnv().LOG_READS_TO_CHANNEL) {
    await ctx.auditLogger.postToChannel(`ℹ️ \`app.info\` \`${app.id}\` by ${interaction.user.tag}`);
  }
  ctx.auditLogger.record({
    userId: interaction.user.id,
    userTag: interaction.user.tag,
    guildId: interaction.guildId,
    channelId: interaction.channelId,
    command: 'app.info',
    appId: app.id,
    result: 'ok',
    durationMs: 0,
  });

  await interaction.editReply({ embeds: [embed] });
}

async function handleLogs(ctx: OberonContext, interaction: ChatInputCommandInteraction): Promise<void> {
  const startMs = Date.now();
  const isPublic = interaction.options.getBoolean('public') ?? false;
  await interaction.deferReply({ ephemeral: !isPublic });

  const appId = interaction.options.getString('app', true);
  const app = findAppById(ctx.getAppsConfig(), appId);
  if (!app) {
    await interaction.editReply({ embeds: [buildErrorEmbed(`Unknown app \`${appId}\`.`)] });
    return;
  }

  const container = interaction.options.getString('container') ?? app.defaultLogContainer;
  if (!app.containers.includes(container)) {
    await interaction.editReply({
      embeds: [buildErrorEmbed(`Container \`${container}\` is not part of **${app.name}**.`)],
    });
    return;
  }

  const lines = interaction.options.getInteger('lines') ?? 50;
  const sinceStr = interaction.options.getString('since');
  const sinceSeconds = sinceStr ? parseDurationSeconds(sinceStr) : null;
  if (sinceStr && sinceSeconds === null) {
    await interaction.editReply({
      embeds: [buildErrorEmbed('Invalid `since` format. Try `5m`, `1h`, or `24h`.')],
    });
    return;
  }

  const filter = interaction.options.getString('filter') ?? undefined;
  const errorsOnly = interaction.options.getBoolean('errors_only') ?? false;

  const inspect = await ctx.docker.inspectContainer(container).catch(() => null);
  const rawLogs = await ctx.docker.getContainerLogs(container, {
    tail: lines,
    sinceSeconds: sinceSeconds ?? undefined,
    isTty: Boolean(inspect?.Config?.Tty),
  });

  const formatted = formatLogsForDiscord(rawLogs, ctx.redactor, { filter, errorsOnly });
  const redactedNote =
    formatted.redactedCount > 0
      ? `\n*${formatted.redactedCount} secret value${formatted.redactedCount === 1 ? '' : 's'} hidden.*`
      : '';

  ctx.auditLogger.record({
    userId: interaction.user.id,
    userTag: interaction.user.tag,
    guildId: interaction.guildId,
    channelId: interaction.channelId,
    command: 'app.logs',
    appId: app.id,
    options: { container, lines, since: sinceStr, errorsOnly, public: isPublic },
    result: 'ok',
    durationMs: Date.now() - startMs,
    detail: `${formatted.lineCount} lines`,
  });

  if (ctx.getEnv().LOG_READS_TO_CHANNEL) {
    await ctx.auditLogger.postToChannel(
      `📄 \`app.logs\` \`${app.id}/${container}\` (${formatted.lineCount} lines) by ${interaction.user.tag}`,
    );
  }

  if (formatted.mode === 'empty') {
    await interaction.editReply({
      content: `No matching log lines for \`${container}\`.`,
    });
    return;
  }

  if (formatted.mode === 'inline') {
    await interaction.editReply({
      content: `Logs for \`${container}\` (${formatted.lineCount} lines):${redactedNote}\n\`\`\`\n${formatted.content}\n\`\`\``,
    });
    return;
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const file = new AttachmentBuilder(Buffer.from(formatted.content, 'utf8'), {
    name: `${app.id}-${container}-${stamp}.log`,
  });
  await interaction.editReply({
    content: `Logs for \`${container}\` (${formatted.lineCount} lines attached).${redactedNote}`,
    files: [file],
  });
}

async function handleStats(ctx: OberonContext, interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply();
  const appId = interaction.options.getString('app');
  const appsConfig = ctx.getAppsConfig();

  const targetContainers: Array<{ appName: string; container: string }> = [];
  if (appId) {
    const app = findAppById(appsConfig, appId);
    if (!app) {
      await interaction.editReply({ embeds: [buildErrorEmbed(`Unknown app \`${appId}\`.`)] });
      return;
    }
    for (const c of app.containers) {
      targetContainers.push({ appName: app.name, container: c });
    }
  } else {
    for (const app of appsConfig.apps) {
      for (const c of app.containers) {
        targetContainers.push({ appName: app.name, container: c });
      }
    }
  }

  const rows = await Promise.all(
    targetContainers.map(async ({ appName, container }) => {
      try {
        const raw = await ctx.docker.getContainerStats(container);
        return {
          appName,
          container,
          stats: parseContainerStats(raw),
          error: null as string | null,
        };
      } catch (err) {
        return {
          appName,
          container,
          stats: null,
          error: err instanceof DockerProxyError ? err.friendlyMessage : 'Stats unavailable',
        };
      }
    }),
  );

  rows.sort((a, b) => (b.stats?.cpuPercent ?? -1) - (a.stats?.cpuPercent ?? -1));

  const embed = new EmbedBuilder()
    .setTitle(appId ? `📊 Container Stats · ${appId}` : '📊 Managed Container Stats')
    .setColor(ATLAS_COLORS.info)
    .setTimestamp(new Date())
    .setFooter({ text: 'Sorted by CPU % · Oberon' });

  for (const row of rows.slice(0, 20)) {
    if (!row.stats) {
      embed.addFields({ name: `\`${row.container}\``, value: `⚠️ ${row.error}`, inline: false });
      continue;
    }
    const s = row.stats;
    const memLimit = s.memoryLimitBytes > 0 ? formatBytes(s.memoryLimitBytes) : '—';
    embed.addFields({
      name: `\`${row.container}\` (${row.appName})`,
      value: `CPU: **${s.cpuPercent.toFixed(1)}%** · Mem: **${formatBytes(s.memoryUsedBytes)}** / ${memLimit} (${s.memoryPercent.toFixed(1)}%)\nNet: ↓ ${formatBytes(s.netRxBytes)} ↑ ${formatBytes(s.netTxBytes)} · Disk I/O: R ${formatBytes(s.blockReadBytes)} W ${formatBytes(s.blockWriteBytes)}`,
      inline: false,
    });
  }

  await interaction.editReply({ embeds: [embed] });
}

async function handleEvents(ctx: OberonContext, interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply();
  const appId = interaction.options.getString('app', true);
  const hours = interaction.options.getInteger('hours') ?? 24;
  const app = findAppById(ctx.getAppsConfig(), appId);
  if (!app) {
    await interaction.editReply({ embeds: [buildErrorEmbed(`Unknown app \`${appId}\`.`)] });
    return;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const sinceSec = nowSec - hours * 3600;
  const events = await ctx.docker.getEvents(sinceSec, nowSec);
  const containerSet = new Set(app.containers);

  const matching = events
    .filter((ev) => {
      const name = ev.Actor?.Attributes?.name;
      return name ? containerSet.has(name) : false;
    })
    .slice(-25)
    .reverse();

  const embed = new EmbedBuilder()
    .setTitle(`📅 Docker Events · ${app.name} (last ${hours}h)`)
    .setColor(ATLAS_COLORS.info)
    .setTimestamp(new Date());

  if (matching.length === 0) {
    embed.setDescription('No container lifecycle events recorded in this window.');
  } else {
    const lines = matching.map((ev) => {
      const name = ev.Actor?.Attributes?.name ?? 'unknown';
      const action = ev.Action || ev.status || 'event';
      const exitCode = ev.Actor?.Attributes?.exitCode;
      const suffix = exitCode && exitCode !== '0' ? ` (exitCode=${exitCode})` : '';
      return `• ${discordTimestamp(ev.time, 'R')} \`${name}\` — **${action}**${suffix}`;
    });
    embed.setDescription(lines.join('\n').slice(0, 4000));
  }

  await interaction.editReply({ embeds: [embed] });
}

async function handleRestartPrompt(
  ctx: OberonContext,
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  const appId = interaction.options.getString('app', true);
  const container = interaction.options.getString('container') ?? undefined;
  const reason = interaction.options.getString('reason') ?? undefined;
  const appsConfig = ctx.getAppsConfig();
  const app = findAppById(appsConfig, appId);

  if (!app) {
    await interaction.reply({ embeds: [buildErrorEmbed(`Unknown app \`${appId}\`.`)], ephemeral: true });
    return;
  }
  if (app.protect.includes('restart')) {
    await interaction.reply({
      embeds: [buildErrorEmbed(`**${app.name}** is protected against restarts.`)],
      ephemeral: true,
    });
    return;
  }
  if (container && !app.containers.includes(container)) {
    await interaction.reply({
      embeds: [buildErrorEmbed(`Container \`${container}\` does not belong to **${app.name}**.`)],
      ephemeral: true,
    });
    return;
  }

  const plan = buildRestartPlan(app, appsConfig.defaults, container);
  const cooldown = evaluateActionCooldown({
    lastActionMs: ctx.stateStore.getLastActionTime(`restart:${app.id}`),
    cooldownSeconds: plan.timeouts.restartCooldownSeconds,
    recentGlobalRestartsLastHour: ctx.stateStore.countGlobalRestartsLastHour(),
    globalRestartLimitPerHour: ctx.getEnv().GLOBAL_RESTART_LIMIT_PER_HOUR,
  });
  if (!cooldown.allowed) {
    await interaction.reply({ embeds: [buildErrorEmbed(cooldown.message)], ephemeral: true });
    return;
  }

  const active = ctx.inFlight.get(app.id);
  if (active) {
    await interaction.reply({
      embeds: [
        buildErrorEmbed(
          `**${app.name}** is already ${active.action}ing (started by ${active.startedByTag}).`,
        ),
      ],
      ephemeral: true,
    });
    return;
  }

  const atlasStatus = await ctx.atlas.getStatus({ useCache: true }).catch(() => null);
  const monitorSummary =
    plan.atlasMonitors.length > 0
      ? plan.atlasMonitors
          .map((id) => {
            const m = atlasStatus?.monitors.find((x) => x.id === id);
            const b = statusDotAndWord(m?.status ?? 'unknown');
            const since = m?.since ? ` (${discordTimestamp(m.since, 'R')})` : '';
            return `${b.dot} ${m?.name ?? id} ${b.word}${since}`;
          })
          .join(' · ')
      : 'None linked';

  const orderText = plan.containers.map((c) => `\`${c}\``).join(' → ');
  const msg = [
    `⚠️ **Restart ${app.name}?**`,
    `Containers: ${orderText}`,
    `Atlas now: ${monitorSummary}`,
    reason ? `Reason: ${reason}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  await sendConfirmationPrompt(interaction, ctx.stateStore, {
    action: 'app.restart',
    commandKey: 'app.restart',
    userId: interaction.user.id,
    message: msg,
    confirmLabel: 'Restart',
    confirmStyle: ButtonStyle.Danger,
    payload: { appId: app.id, container, reason },
    ttlSeconds: ctx.getEnv().CONFIRM_TIMEOUT_SECONDS,
  });
}

async function handleStopPrompt(
  ctx: OberonContext,
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  const appId = interaction.options.getString('app', true);
  const reason = interaction.options.getString('reason', true);
  const app = findAppById(ctx.getAppsConfig(), appId);

  if (!app) {
    await interaction.reply({ embeds: [buildErrorEmbed(`Unknown app \`${appId}\`.`)], ephemeral: true });
    return;
  }
  if (app.protect.includes('stop')) {
    await interaction.reply({
      embeds: [buildErrorEmbed(`**${app.name}** is protected against stopping.`)],
      ephemeral: true,
    });
    return;
  }

  const msg = [
    `🛑 **Stop ${app.name}?**`,
    `Containers: ${app.containers.map((c) => `\`${c}\``).join(', ')}`,
    `Reason: ${reason}`,
    '⚠️ **Atlas will report this as down.**',
  ].join('\n');

  await sendConfirmationPrompt(interaction, ctx.stateStore, {
    action: 'app.stop',
    commandKey: 'app.stop',
    userId: interaction.user.id,
    message: msg,
    confirmLabel: 'Stop App',
    confirmStyle: ButtonStyle.Danger,
    payload: { appId: app.id, reason },
    ttlSeconds: ctx.getEnv().CONFIRM_TIMEOUT_SECONDS,
  });
}

async function handleStart(ctx: OberonContext, interaction: ChatInputCommandInteraction): Promise<void> {
  const appId = interaction.options.getString('app', true);
  const app = findAppById(ctx.getAppsConfig(), appId);
  if (!app) {
    await interaction.reply({ embeds: [buildErrorEmbed(`Unknown app \`${appId}\`.`)], ephemeral: true });
    return;
  }

  await interaction.deferReply();
  const msg = await interaction.editReply({ content: `🔄 Starting **${app.name}**…` });
  await executeRestartOrStart(
    'start',
    app.id,
    undefined,
    undefined,
    {
      userId: interaction.user.id,
      userTag: interaction.user.tag,
      guildId: interaction.guildId,
      channelId: interaction.channelId,
    },
    makeActionDeps(ctx),
    {
      update: async (text) => {
        await msg.edit({ content: text });
      },
    },
  );
}

export async function handleConfirmAppRestart(
  ctx: OberonContext,
  interaction: ButtonInteraction,
  payload: Record<string, unknown>,
): Promise<void> {
  const appId = String(payload.appId ?? '');
  const container = typeof payload.container === 'string' ? payload.container : undefined;
  const reason = typeof payload.reason === 'string' ? payload.reason : undefined;
  const app = findAppById(ctx.getAppsConfig(), appId);

  await interaction.update({ content: `Restart confirmed for **${app?.name ?? appId}**.`, components: [] });
  const channel = interaction.channel;
  if (!channel || !channel.isTextBased() || !('send' in channel)) {
    return;
  }

  const publicMsg = await channel.send({
    content: `🔄 **Restarting ${app?.name ?? appId}…** requested by ${interaction.user.tag}`,
  });

  await executeRestartOrStart(
    'restart',
    appId,
    container,
    reason,
    {
      userId: interaction.user.id,
      userTag: interaction.user.tag,
      guildId: interaction.guildId,
      channelId: interaction.channelId,
    },
    makeActionDeps(ctx),
    {
      update: async (text) => {
        await publicMsg.edit({ content: text });
      },
    },
  );
}

export async function handleConfirmAppStop(
  ctx: OberonContext,
  interaction: ButtonInteraction,
  payload: Record<string, unknown>,
): Promise<void> {
  const appId = String(payload.appId ?? '');
  const reason = String(payload.reason ?? 'No reason provided');
  const app = findAppById(ctx.getAppsConfig(), appId);

  await interaction.update({ content: `Stop confirmed for **${app?.name ?? appId}**.`, components: [] });
  const channel = interaction.channel;
  if (!channel || !channel.isTextBased() || !('send' in channel)) {
    return;
  }

  const publicMsg = await channel.send({
    content: `🛑 **Stopping ${app?.name ?? appId}…** requested by ${interaction.user.tag}`,
  });

  await executeStop(
    appId,
    reason,
    {
      userId: interaction.user.id,
      userTag: interaction.user.tag,
      guildId: interaction.guildId,
      channelId: interaction.channelId,
    },
    makeActionDeps(ctx),
    {
      update: async (text) => {
        await publicMsg.edit({ content: text });
      },
    },
  );
}

export const appCommand: CommandModule = {
  name: 'app',
  async execute(ctx: OberonContext, interaction: ChatInputCommandInteraction) {
    const sub = interaction.options.getSubcommand(true);
    try {
      if (sub === 'list') await handleList(ctx, interaction);
      else if (sub === 'info') await handleInfo(ctx, interaction);
      else if (sub === 'logs') await handleLogs(ctx, interaction);
      else if (sub === 'stats') await handleStats(ctx, interaction);
      else if (sub === 'restart') await handleRestartPrompt(ctx, interaction);
      else if (sub === 'events') await handleEvents(ctx, interaction);
      else if (sub === 'stop') await handleStopPrompt(ctx, interaction);
      else if (sub === 'start') await handleStart(ctx, interaction);
    } catch (err) {
      if (err instanceof DockerProxyError) {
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
    const appsConfig = ctx.getAppsConfig();

    if (focused.name === 'container') {
      const appId = interaction.options.getString('app');
      const app = appId ? findAppById(appsConfig, appId) : undefined;
      const containers = app ? app.containers : appsConfig.apps.flatMap((a) => a.containers);
      const items = containers.map((c) => ({ id: c, label: c, state: 'unknown' as HealthState }));
      await interaction.respond(orderAutocompleteChoices(items, focused.value));
      return;
    }

    if (focused.name === 'app') {
      const atlasStatus = await ctx.atlas.getStatus({ useCache: true }).catch(() => null);
      const items = appsConfig.apps.map((app) => {
        const linked = app.atlasMonitors
          .map((id) => atlasStatus?.monitors.find((m) => m.id === id))
          .filter((m): m is NonNullable<typeof m> => Boolean(m));

        let state: HealthState = 'unknown';
        if (linked.some((m) => m.status === 'down')) state = 'down';
        else if (linked.some((m) => m.status === 'degraded')) state = 'degraded';
        else if (linked.length > 0 && linked.every((m) => m.status === 'up')) state = 'up';

        return {
          id: app.id,
          label: `${app.name} (${app.id})`,
          state,
        };
      });
      await interaction.respond(orderAutocompleteChoices(items, focused.value));
    }
  },
};

export function formatContainerElapsed(sec: number): string {
  return formatDurationSeconds(sec);
}
