import {
  type AutocompleteInteraction,
  type ButtonInteraction,
  ButtonStyle,
  type ChatInputCommandInteraction,
  EmbedBuilder,
} from 'discord.js';
import { loadAppsConfig } from '../../config/apps.js';
import { orderAutocompleteChoices } from '../../core/autocomplete-order.js';
import { formatDurationSeconds } from '../../core/duration.js';
import {
  COMMAND_PERMISSIONS,
  getCommandsForLevel,
  resolveUserLevel,
} from '../../core/permissions.js';
import { sendConfirmationPrompt } from '../../discord/confirm.js';
import { ATLAS_COLORS, buildErrorEmbed, discordTimestamp } from '../../discord/embeds.js';
import { type CommandModule, extractRoleIds, toPermissionConfig } from '../../discord/router.js';
import { type OberonContext } from '../context.js';

const OBERON_VERSION = '0.1.0';

async function handleHelp(ctx: OberonContext, interaction: ChatInputCommandInteraction): Promise<void> {
  const permConfig = toPermissionConfig(ctx);
  const level = resolveUserLevel(interaction.user.id, extractRoleIds(interaction), permConfig) ?? 'viewer';
  const query = interaction.options.getString('command')?.trim().toLowerCase();

  if (query) {
    const normalized = query.replace(/^\//, '').replace(/\s+/g, '.');
    const spec = COMMAND_PERMISSIONS[normalized];
    if (!spec) {
      await interaction.reply({
        embeds: [buildErrorEmbed(`Command \`${query}\` not found.`)],
        ephemeral: true,
      });
      return;
    }
    const embed = new EmbedBuilder()
      .setTitle(`📖 /${spec.key.replace('.', ' ')}`)
      .setColor(ATLAS_COLORS.info)
      .setDescription(spec.description)
      .addFields(
        { name: 'Required Level', value: spec.level, inline: true },
        { name: 'Type', value: spec.mutating ? 'Action (mutating)' : 'Read-only', inline: true },
      );
    await interaction.reply({ embeds: [embed], ephemeral: true });
    return;
  }

  const allowed = getCommandsForLevel(level);
  const lines = allowed.map(
    (s) => `• \`/${s.key.replace('.', ' ')}\` (${s.level}) — ${s.description}`,
  );

  const embed = new EmbedBuilder()
    .setTitle(`👑 Oberon Help · Your level: ${level}`)
    .setColor(ATLAS_COLORS.info)
    .setDescription(lines.join('\n').slice(0, 4000))
    .setFooter({ text: 'Oberon · part of yudistira.dev' });

  await interaction.reply({ embeds: [embed], ephemeral: true });
}

async function handlePing(ctx: OberonContext, interaction: ChatInputCommandInteraction): Promise<void> {
  const sentAt = Date.now();
  await interaction.deferReply();
  const roundTripMs = Date.now() - sentAt;
  const gatewayMs = Math.round(ctx.client.ws.ping);

  const [atlasPing, dockerPing] = await Promise.all([
    ctx.atlas.ping().then((ms) => `${ms}ms`).catch(() => 'unreachable'),
    ctx.docker.ping().then((ms) => `${ms}ms`).catch(() => 'unreachable'),
  ]);

  const embed = new EmbedBuilder()
    .setTitle('🏓 Oberon Latency')
    .setColor(
      atlasPing === 'unreachable' || dockerPing === 'unreachable'
        ? ATLAS_COLORS.degraded
        : ATLAS_COLORS.up,
    )
    .addFields(
      { name: 'Discord Gateway', value: `${gatewayMs >= 0 ? `${gatewayMs}ms` : '—'}`, inline: true },
      { name: 'Round Trip', value: `${roundTripMs}ms`, inline: true },
      { name: 'Atlas API', value: atlasPing, inline: true },
      { name: 'Docker Proxy', value: dockerPing, inline: true },
    )
    .setTimestamp(new Date());

  await interaction.editReply({ embeds: [embed] });
}

async function handleAbout(ctx: OberonContext, interaction: ChatInputCommandInteraction): Promise<void> {
  const env = ctx.getEnv();
  const uptimeSec = Math.floor((Date.now() - ctx.startedAtMs) / 1000);
  const commit = env.GIT_COMMIT ? `\`${env.GIT_COMMIT.slice(0, 7)}\`` : 'unknown';

  const embed = new EmbedBuilder()
    .setTitle('👑 Oberon')
    .setColor(ATLAS_COLORS.info)
    .setDescription(
      'The king who keeps the court in order. Discord control room for the yudistira.dev home server.\n\nOberon · part of yudistira.dev',
    )
    .addFields(
      { name: 'Version', value: OBERON_VERSION, inline: true },
      { name: 'Commit', value: commit, inline: true },
      { name: 'Uptime', value: formatDurationSeconds(uptimeSec), inline: true },
      {
        name: 'Ecosystem',
        value: `[Status Page (Atlas)](${env.ATLAS_PUBLIC_URL}) · [yudistira.dev](https://yudistira.dev) · Atlas · Rhea · Charon`,
        inline: false,
      },
    )
    .setTimestamp(new Date());

  await interaction.reply({ embeds: [embed] });
}

async function handleAudit(ctx: OberonContext, interaction: ChatInputCommandInteraction): Promise<void> {
  const limit = interaction.options.getInteger('limit') ?? 20;
  const user = interaction.options.getUser('user');
  const appId = interaction.options.getString('app') ?? undefined;

  const entries = ctx.auditStore.query({
    limit,
    userId: user?.id,
    appId,
  });

  const embed = new EmbedBuilder()
    .setTitle(`📜 Audit Log (showing ${entries.length})`)
    .setColor(ATLAS_COLORS.info)
    .setTimestamp(new Date());

  if (entries.length === 0) {
    embed.setDescription('No matching audit entries.');
  } else {
    const lines = entries.map((e) => {
      const appStr = e.appId ? ` \`${e.appId}\`` : '';
      const reasonStr = e.reason ? ` — "${ctx.redactor.redact(e.reason).text.slice(0, 60)}"` : '';
      return `• ${discordTimestamp(e.timestamp, 'R')} **${e.userTag}** \`${e.command}\`${appStr} → **${e.result}** (${e.durationMs}ms)${reasonStr}`;
    });
    embed.setDescription(lines.join('\n').slice(0, 4000));
  }

  await interaction.reply({ embeds: [embed], ephemeral: true });
}

async function handlePermissions(ctx: OberonContext, interaction: ChatInputCommandInteraction): Promise<void> {
  const env = ctx.getEnv();
  const lockdown = ctx.stateStore.getLockdown();

  const fmtList = (items: string[], wrap: (id: string) => string, empty: string): string =>
    items.length > 0 ? items.map(wrap).join(', ') : empty;

  const embed = new EmbedBuilder()
    .setTitle('🔐 Oberon Permissions Overview')
    .setColor(lockdown.locked || env.READ_ONLY ? ATLAS_COLORS.degraded : ATLAS_COLORS.info)
    .addFields(
      { name: 'Allowed Guilds', value: fmtList(env.ALLOWED_GUILD_IDS, (id) => `\`${id}\``, 'none'), inline: false },
      { name: 'Allowed Channels', value: fmtList(env.ALLOWED_CHANNEL_IDS, (id) => `<#${id}>`, 'none'), inline: false },
      {
        name: 'Viewer Roles',
        value: fmtList(env.VIEWER_ROLE_IDS, (id) => `<@&${id}>`, 'Everyone in allowed channels'),
        inline: false,
      },
      { name: 'Operator Roles', value: fmtList(env.OPERATOR_ROLE_IDS, (id) => `<@&${id}>`, 'none (owners only)'), inline: false },
      { name: 'Owners (by User ID)', value: fmtList(env.OWNER_USER_IDS, (id) => `<@${id}>`, 'none'), inline: false },
      {
        name: 'Safety State',
        value: `READ_ONLY: **${env.READ_ONLY}** · Lockdown: **${lockdown.locked ? `ACTIVE (${lockdown.reason ?? 'no reason'})` : 'off'}**`,
        inline: false,
      },
    )
    .setTimestamp(new Date());

  await interaction.reply({ embeds: [embed], ephemeral: true });
}

async function handleLockdown(ctx: OberonContext, interaction: ChatInputCommandInteraction): Promise<void> {
  const reason = interaction.options.getString('reason', true);
  ctx.stateStore.setLockdown({
    locked: true,
    reason,
    lockedById: interaction.user.id,
    lockedByTag: interaction.user.tag,
    lockedAt: Date.now(),
  });

  ctx.auditLogger.record({
    userId: interaction.user.id,
    userTag: interaction.user.tag,
    guildId: interaction.guildId,
    channelId: interaction.channelId,
    command: 'oberon.lockdown',
    result: 'ok',
    durationMs: 0,
    reason,
  });

  const alertLine = `🔒 **LOCKDOWN activated** by ${interaction.user.tag}: ${reason}. All mutating actions are blocked until \`/oberon unlock\`.`;
  await ctx.auditLogger.postToChannel(alertLine);
  await interaction.reply({ content: alertLine });
}

async function handleUnlockPrompt(ctx: OberonContext, interaction: ChatInputCommandInteraction): Promise<void> {
  const current = ctx.stateStore.getLockdown();
  if (!current.locked) {
    await interaction.reply({ content: 'Oberon is not currently locked down.', ephemeral: true });
    return;
  }

  await sendConfirmationPrompt(interaction, ctx.stateStore, {
    action: 'oberon.unlock',
    commandKey: 'oberon.unlock',
    userId: interaction.user.id,
    message: `🔓 **Lift lockdown?**\nLocked by ${current.lockedByTag ?? 'owner'}: ${current.reason ?? 'no reason given'}`,
    confirmLabel: 'Unlock Oberon',
    confirmStyle: ButtonStyle.Success,
    payload: {},
    ttlSeconds: ctx.getEnv().CONFIRM_TIMEOUT_SECONDS,
  });
}

export async function handleConfirmUnlock(
  ctx: OberonContext,
  interaction: ButtonInteraction,
  _payload: Record<string, unknown>,
): Promise<void> {
  ctx.stateStore.setLockdown({ locked: false });
  ctx.auditLogger.record({
    userId: interaction.user.id,
    userTag: interaction.user.tag,
    guildId: interaction.guildId,
    channelId: interaction.channelId,
    command: 'oberon.unlock',
    result: 'ok',
    durationMs: 0,
  });
  await ctx.auditLogger.postToChannel(`🔓 **Lockdown lifted** by ${interaction.user.tag}.`);
  await interaction.update({ content: '🔓 Lockdown lifted. Mutating actions are re-enabled.', components: [] });
}

async function handleReload(ctx: OberonContext, interaction: ChatInputCommandInteraction): Promise<void> {
  const env = ctx.getEnv();
  try {
    const nextConfig = loadAppsConfig(env.APPS_CONFIG_PATH);
    ctx.setAppsConfig(nextConfig);
    ctx.auditLogger.record({
      userId: interaction.user.id,
      userTag: interaction.user.tag,
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      command: 'oberon.reload',
      result: 'ok',
      durationMs: 0,
      detail: `${nextConfig.apps.length} apps loaded`,
    });
    await interaction.reply({
      content: `✅ Reloaded \`${env.APPS_CONFIG_PATH}\` (${nextConfig.apps.length} managed apps). Note: update the socket-proxy allow-list if container names changed.`,
      ephemeral: true,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Validation failed';
    ctx.auditLogger.record({
      userId: interaction.user.id,
      userTag: interaction.user.tag,
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      command: 'oberon.reload',
      result: 'failed',
      durationMs: 0,
      detail: msg,
    });
    await interaction.reply({
      embeds: [buildErrorEmbed(`Reload failed — keeping previous configuration.\n${msg}`)],
      ephemeral: true,
    });
  }
}

export const oberonCommand: CommandModule = {
  name: 'oberon',
  async execute(ctx: OberonContext, interaction: ChatInputCommandInteraction) {
    const sub = interaction.options.getSubcommand(true);
    if (sub === 'help') await handleHelp(ctx, interaction);
    else if (sub === 'ping') await handlePing(ctx, interaction);
    else if (sub === 'about') await handleAbout(ctx, interaction);
    else if (sub === 'audit') await handleAudit(ctx, interaction);
    else if (sub === 'permissions') await handlePermissions(ctx, interaction);
    else if (sub === 'lockdown') await handleLockdown(ctx, interaction);
    else if (sub === 'unlock') await handleUnlockPrompt(ctx, interaction);
    else if (sub === 'reload') await handleReload(ctx, interaction);
  },
  async autocomplete(ctx: OberonContext, interaction: AutocompleteInteraction) {
    const focused = interaction.options.getFocused(true);
    if (focused.name !== 'app') return;
    const items = ctx.getAppsConfig().apps.map((a) => ({
      id: a.id,
      label: `${a.name} (${a.id})`,
      state: 'unknown' as const,
    }));
    await interaction.respond(orderAutocompleteChoices(items, focused.value));
  },
};
