import {
  type ButtonInteraction,
  ButtonStyle,
  type ChatInputCommandInteraction,
  EmbedBuilder,
} from 'discord.js';
import { evaluateActionCooldown } from '../../core/cooldown.js';
import { sendConfirmationPrompt } from '../../discord/confirm.js';
import { ATLAS_COLORS, buildErrorEmbed, discordTimestamp } from '../../discord/embeds.js';
import { type CommandModule } from '../../discord/router.js';
import { type OberonContext } from '../context.js';

export const mediaCommand: CommandModule = {
  name: 'media',
  async execute(ctx: OberonContext, interaction: ChatInputCommandInteraction) {
    const jellyfin = ctx.integrations.jellyfin;
    if (!jellyfin) {
      await interaction.reply({ embeds: [buildErrorEmbed('Jellyfin integration is not configured.')], ephemeral: true });
      return;
    }

    const sub = interaction.options.getSubcommand(true);
    if (sub === 'now-playing') {
      await interaction.deferReply();
      const sessions = await jellyfin.getNowPlaying();
      const embed = new EmbedBuilder()
        .setTitle('🎬 Jellyfin · Now Playing')
        .setColor(ATLAS_COLORS.info)
        .setTimestamp(new Date());

      if (sessions.length === 0) {
        embed.setDescription('Nothing is playing right now.');
      } else {
        for (const s of sessions) {
          const prog = s.progressPercent !== null ? ` · ${s.progressPercent}%` : '';
          const state = s.paused ? '⏸️ Paused' : '▶️ Playing';
          embed.addFields({
            name: `${s.user} (${s.device})`,
            value: `${state} **${s.title}** · \`${s.playMethod}\`${prog}`,
            inline: false,
          });
        }
      }
      await interaction.editReply({ embeds: [embed] });
      return;
    }

    if (sub === 'latest') {
      await interaction.deferReply();
      const items = await jellyfin.getLatest(10);
      const embed = new EmbedBuilder()
        .setTitle('🆕 Jellyfin · Latest Additions')
        .setColor(ATLAS_COLORS.info)
        .setTimestamp(new Date());

      if (items.length === 0) {
        embed.setDescription('No recent items found.');
      } else {
        const lines = items.map((item) => {
          const yr = item.year ? ` (${item.year})` : '';
          const added = item.addedAt ? ` · ${discordTimestamp(item.addedAt, 'R')}` : '';
          return `• **${item.name}**${yr} [${item.type}]${added}`;
        });
        embed.setDescription(lines.join('\n').slice(0, 4000));
      }
      await interaction.editReply({ embeds: [embed] });
      return;
    }

    if (sub === 'scan') {
      const cooldown = evaluateActionCooldown({
        lastActionMs: ctx.stateStore.getLastActionTime('media.scan'),
        cooldownSeconds: 120,
        recentGlobalRestartsLastHour: 0,
        globalRestartLimitPerHour: ctx.getEnv().GLOBAL_RESTART_LIMIT_PER_HOUR,
      });
      if (!cooldown.allowed) {
        await interaction.reply({ embeds: [buildErrorEmbed(cooldown.message)], ephemeral: true });
        return;
      }

      await sendConfirmationPrompt(interaction, ctx.stateStore, {
        action: 'media.scan',
        commandKey: 'media.scan',
        userId: interaction.user.id,
        message: '📚 **Start a Jellyfin library scan?**',
        confirmLabel: 'Start Scan',
        confirmStyle: ButtonStyle.Primary,
        payload: {},
        ttlSeconds: ctx.getEnv().CONFIRM_TIMEOUT_SECONDS,
      });
    }
  },
};

export async function handleConfirmMediaScan(
  ctx: OberonContext,
  interaction: ButtonInteraction,
  _payload: Record<string, unknown>,
): Promise<void> {
  const jellyfin = ctx.integrations.jellyfin;
  if (!jellyfin) {
    await interaction.update({ content: 'Jellyfin is not configured.', components: [] });
    return;
  }

  const startMs = Date.now();
  await interaction.update({ content: '📚 Starting Jellyfin library scan…', components: [] });
  try {
    ctx.stateStore.recordActionTime('media.scan', startMs);
    await jellyfin.triggerScan();
    ctx.auditLogger.record({
      userId: interaction.user.id,
      userTag: interaction.user.tag,
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      command: 'media.scan',
      result: 'ok',
      durationMs: Date.now() - startMs,
    });
    await ctx.auditLogger.postToChannel(`📚 \`media.scan\` started by ${interaction.user.tag}`);
    await interaction.followUp({ content: '✅ Jellyfin library scan started.' });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Scan failed';
    ctx.auditLogger.record({
      userId: interaction.user.id,
      userTag: interaction.user.tag,
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      command: 'media.scan',
      result: 'failed',
      durationMs: Date.now() - startMs,
      detail: msg,
    });
    await interaction.followUp({ embeds: [buildErrorEmbed(msg)], ephemeral: true });
  }
}
