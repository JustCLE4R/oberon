import { type ChatInputCommandInteraction, EmbedBuilder } from 'discord.js';
import { ATLAS_COLORS, buildErrorEmbed, discordTimestamp } from '../../discord/embeds.js';
import { type CommandModule } from '../../discord/router.js';
import { type OberonContext } from '../context.js';

export const arrCommand: CommandModule = {
  name: 'arr',
  async execute(ctx: OberonContext, interaction: ChatInputCommandInteraction) {
    const arr = ctx.integrations.arr;
    if (!arr) {
      await interaction.reply({ embeds: [buildErrorEmbed('*arr integration is not configured.')], ephemeral: true });
      return;
    }

    const sub = interaction.options.getSubcommand(true);
    await interaction.deferReply();

    if (sub === 'queue') {
      const { items, errors } = await arr.getQueues();
      const embed = new EmbedBuilder()
        .setTitle('⬇️ *arr Download Queue')
        .setColor(errors.length > 0 ? ATLAS_COLORS.degraded : ATLAS_COLORS.info)
        .setTimestamp(new Date());

      if (items.length === 0) {
        embed.setDescription('Download queue is empty.');
      } else {
        const lines = items.slice(0, 15).map(
          (item) => `• **[${item.service}]** ${item.title} — **${item.progressPercent}%** (ETA: ${item.eta}, ${item.status})`,
        );
        embed.setDescription(lines.join('\n').slice(0, 4000));
      }
      if (errors.length > 0) {
        embed.addFields({ name: 'Errors', value: errors.join('\n').slice(0, 1024), inline: false });
      }
      await interaction.editReply({ embeds: [embed] });
      return;
    }

    if (sub === 'upcoming') {
      const { items, errors } = await arr.getUpcoming(7);
      const embed = new EmbedBuilder()
        .setTitle('📅 *arr Upcoming (Next 7 Days)')
        .setColor(ATLAS_COLORS.info)
        .setTimestamp(new Date());

      if (items.length === 0) {
        embed.setDescription('No upcoming episodes or films in the next 7 days.');
      } else {
        const lines = items.slice(0, 20).map(
          (item) => `• ${discordTimestamp(item.dateIso, 'R')} **[${item.service}]** ${item.title}`,
        );
        embed.setDescription(lines.join('\n').slice(0, 4000));
      }
      if (errors.length > 0) {
        embed.addFields({ name: 'Errors', value: errors.join('\n').slice(0, 1024), inline: false });
      }
      await interaction.editReply({ embeds: [embed] });
      return;
    }

    if (sub === 'health') {
      const { warnings, errors } = await arr.getHealth();
      const embed = new EmbedBuilder()
        .setTitle('🩺 *arr Health Warnings')
        .setColor(
          warnings.length > 0 || errors.length > 0 ? ATLAS_COLORS.degraded : ATLAS_COLORS.up,
        )
        .setTimestamp(new Date());

      if (warnings.length === 0 && errors.length === 0) {
        embed.setDescription('All configured *arr services report healthy.');
      } else {
        const lines = warnings.map(
          (w) => `• **[${w.service}]** (${w.type}) ${ctx.redactor.redact(w.message).text}`,
        );
        if (lines.length > 0) {
          embed.setDescription(lines.join('\n').slice(0, 4000));
        }
        if (errors.length > 0) {
          embed.addFields({ name: 'Unreachable', value: errors.join('\n').slice(0, 1024), inline: false });
        }
      }
      await interaction.editReply({ embeds: [embed] });
    }
  },
};
