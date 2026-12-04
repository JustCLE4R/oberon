import { type ChatInputCommandInteraction } from 'discord.js';
import { type CommandModule } from '../../discord/router.js';
import { type ReportPeriod } from '../../report/builder.js';
import { generateReport, renderReportEmbed } from '../../report/scheduler.js';
import { type OberonContext } from '../context.js';

export const reportCommand: CommandModule = {
  name: 'report',
  async execute(ctx: OberonContext, interaction: ChatInputCommandInteraction) {
    const sub = interaction.options.getSubcommand(true);
    if (sub !== 'now') return;

    await interaction.deferReply();
    const period = (interaction.options.getString('period') ?? '24h') as ReportPeriod;
    const report = await generateReport(
      period,
      ctx.getEnv(),
      ctx.atlas,
      ctx.docker,
      ctx.auditStore,
      ctx.stateStore,
    );
    const embed = renderReportEmbed(report, ctx.getEnv().ATLAS_PUBLIC_URL);
    await interaction.editReply({ embeds: [embed] });
  },
};
