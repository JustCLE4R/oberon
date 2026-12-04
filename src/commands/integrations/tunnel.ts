import { type ChatInputCommandInteraction, EmbedBuilder } from 'discord.js';
import { ATLAS_COLORS, buildErrorEmbed, discordTimestamp } from '../../discord/embeds.js';
import { type CommandModule } from '../../discord/router.js';
import { type OberonContext } from '../context.js';

export const tunnelCommand: CommandModule = {
  name: 'tunnel',
  async execute(ctx: OberonContext, interaction: ChatInputCommandInteraction) {
    const cf = ctx.integrations.cloudflare;
    if (!cf) {
      await interaction.reply({ embeds: [buildErrorEmbed('Cloudflare Tunnel integration is not configured.')], ephemeral: true });
      return;
    }

    await interaction.deferReply();
    const status = await cf.getStatus();
    const healthy = status.status.toLowerCase() === 'healthy';

    const embed = new EmbedBuilder()
      .setTitle(`☁️ Cloudflare Tunnel · ${status.name}`)
      .setColor(healthy ? ATLAS_COLORS.up : ATLAS_COLORS.degraded)
      .addFields({ name: 'Status', value: status.status, inline: true })
      .setTimestamp(new Date());

    if (status.connectors.length === 0) {
      embed.addFields({ name: 'Connectors', value: 'No active connections.', inline: false });
    } else {
      const lines = status.connectors.map((c) => {
        const opened = c.openedAt ? ` · opened ${discordTimestamp(c.openedAt, 'R')}` : '';
        const pending = c.pendingReconnect ? ' ⚠️ reconnecting' : '';
        return `• Edge \`${c.colo}\` · v${c.version}${opened}${pending}`;
      });
      embed.addFields({ name: 'Connectors', value: lines.join('\n').slice(0, 1024), inline: false });
    }

    await interaction.editReply({ embeds: [embed] });
  },
};
