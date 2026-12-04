import { type ChatInputCommandInteraction, EmbedBuilder } from 'discord.js';
import { ATLAS_COLORS, buildErrorEmbed } from '../../discord/embeds.js';
import { type CommandModule } from '../../discord/router.js';
import { type OberonContext } from '../context.js';

export const mcCommand: CommandModule = {
  name: 'mc',
  async execute(ctx: OberonContext, interaction: ChatInputCommandInteraction) {
    const mc = ctx.integrations.minecraft;
    if (!mc) {
      await interaction.reply({ embeds: [buildErrorEmbed('Minecraft integration is not configured.')], ephemeral: true });
      return;
    }

    await interaction.deferReply();
    const status = await mc.getStatus();

    const embed = new EmbedBuilder()
      .setTitle(status.online ? '🟢 Minecraft Server · Online' : '🔴 Minecraft Server · Offline')
      .setColor(status.online ? ATLAS_COLORS.up : ATLAS_COLORS.down)
      .setTimestamp(new Date());

    if (status.online) {
      const players =
        status.playerNames.length > 0
          ? `${status.playersOnline}/${status.playersMax}: ${status.playerNames.join(', ')}`
          : `${status.playersOnline}/${status.playersMax}`;
      embed.addFields(
        { name: 'Players', value: players, inline: false },
        { name: 'Version', value: status.version ?? 'unknown', inline: true },
        { name: 'MOTD', value: status.motd || '—', inline: false },
      );
    } else {
      embed.setDescription('Server did not respond to status query.');
    }

    await interaction.editReply({ embeds: [embed] });
  },
};
