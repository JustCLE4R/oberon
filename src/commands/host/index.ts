import {
  type ButtonInteraction,
  ButtonStyle,
  type ChatInputCommandInteraction,
  EmbedBuilder,
} from 'discord.js';
import { formatBytes, formatDurationSeconds, renderProgressBar } from '../../core/duration.js';
import { DockerProxyError } from '../../docker/client.js';
import { parseContainerStats } from '../../docker/types.js';
import { sendConfirmationPrompt } from '../../discord/confirm.js';
import { ATLAS_COLORS, buildErrorEmbed } from '../../discord/embeds.js';
import { type CommandModule } from '../../discord/router.js';
import { readDiskUsage } from '../../host/disk.js';
import { readHostProc } from '../../host/proc.js';
import { readHostThermals } from '../../host/thermal.js';
import { type OberonContext } from '../context.js';

async function handleOverview(ctx: OberonContext, interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply();
  const env = ctx.getEnv();
  const [proc, thermals, disks, containers] = await Promise.all([
    readHostProc(),
    readHostThermals(),
    readDiskUsage(env.DISK_WATCH_PATHS),
    ctx.docker.listContainers(true).catch(() => null),
  ]);

  const embed = new EmbedBuilder()
    .setTitle('🖥️ Host Overview')
    .setColor(ATLAS_COLORS.info)
    .setTimestamp(new Date())
    .setFooter({ text: 'Oberon · part of yudistira.dev' });

  const sysLines: string[] = [];
  if (proc.uptimeSeconds !== null) {
    sysLines.push(`Uptime: **${formatDurationSeconds(proc.uptimeSeconds)}**`);
  }
  if (proc.loadAvg) {
    sysLines.push(
      `Load average (1/5/15): **${proc.loadAvg.load1.toFixed(2)} / ${proc.loadAvg.load5.toFixed(2)} / ${proc.loadAvg.load15.toFixed(2)}**`,
    );
  }
  if (proc.memory) {
    const swapStr =
      proc.memory.swapTotalBytes > 0
        ? ` · Swap: ${formatBytes(proc.memory.swapUsedBytes)} / ${formatBytes(proc.memory.swapTotalBytes)}`
        : '';
    sysLines.push(
      `Memory: **${formatBytes(proc.memory.usedBytes)} / ${formatBytes(proc.memory.totalBytes)}** (${proc.memory.usedPercent.toFixed(1)}%)${swapStr}`,
    );
  }
  if (thermals.length > 0) {
    const topTemp = [...thermals].sort((a, b) => b.celsius - a.celsius)[0]!;
    sysLines.push(`CPU / Thermal (${topTemp.type}): **${topTemp.celsius.toFixed(1)}°C**`);
  }

  embed.addFields({
    name: 'System',
    value: sysLines.length > 0 ? sysLines.join('\n') : 'Host `/proc` stats unavailable in this environment.',
    inline: false,
  });

  if (disks.length > 0) {
    const diskLines = disks.map((d) => {
      const warn = d.usedPercent >= env.DISK_WARN_PERCENT ? ' ⚠️' : '';
      return `\`${d.displayPath}\`: **${d.usedPercent.toFixed(1)}%** (${formatBytes(d.usedBytes)} / ${formatBytes(d.totalBytes)})${warn}`;
    });
    embed.addFields({ name: 'Disks', value: diskLines.join('\n'), inline: false });
  }

  if (containers) {
    const running = containers.filter((c) => c.State === 'running').length;
    const stopped = containers.filter((c) => c.State !== 'running').length;
    const unhealthy = containers.filter((c) =>
      c.Status.toLowerCase().includes('unhealthy'),
    ).length;
    embed.addFields({
      name: 'Docker Containers',
      value: `Running: **${running}** · Stopped: **${stopped}** · Unhealthy: **${unhealthy}**`,
      inline: false,
    });
  } else {
    embed.addFields({ name: 'Docker Containers', value: '⚠️ Docker proxy unreachable.', inline: false });
  }

  await interaction.editReply({ embeds: [embed] });
}

async function handleDisk(ctx: OberonContext, interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply();
  const env = ctx.getEnv();
  const disks = await readDiskUsage(env.DISK_WATCH_PATHS);

  const embed = new EmbedBuilder()
    .setTitle('💾 Host Disk Usage')
    .setColor(
      disks.some((d) => d.usedPercent >= env.DISK_FAIL_PERCENT)
        ? ATLAS_COLORS.down
        : disks.some((d) => d.usedPercent >= env.DISK_WARN_PERCENT)
          ? ATLAS_COLORS.degraded
          : ATLAS_COLORS.up,
    )
    .setTimestamp(new Date())
    .setFooter({ text: `Warning threshold: ${env.DISK_WARN_PERCENT}%` });

  if (disks.length === 0) {
    embed.setDescription('No watched disk paths could be read.');
  } else {
    for (const d of disks) {
      const warn = d.usedPercent >= env.DISK_WARN_PERCENT ? ' ⚠️' : '';
      const bar = renderProgressBar(d.usedPercent);
      embed.addFields({
        name: `\`${d.displayPath}\`${warn}`,
        value: `\`${bar}\` **${d.usedPercent.toFixed(1)}%**\nUsed: **${formatBytes(d.usedBytes)}** · Free: **${formatBytes(d.freeBytes)}** · Total: **${formatBytes(d.totalBytes)}**`,
        inline: false,
      });
    }
  }

  await interaction.editReply({ embeds: [embed] });
}

async function handleTop(ctx: OberonContext, interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply();
  const by = interaction.options.getString('by') ?? 'cpu';
  const limit = interaction.options.getInteger('limit') ?? 10;

  const containers = await ctx.docker.listContainers(false);
  const statsList = await Promise.all(
    containers.slice(0, 40).map(async (c) => {
      const name = (c.Names[0] ?? c.Id.slice(0, 12)).replace(/^\//, '');
      try {
        const raw = await ctx.docker.getContainerStats(name);
        return { name, parsed: parseContainerStats(raw) };
      } catch {
        return null;
      }
    }),
  );

  const valid = statsList.filter((x): x is NonNullable<typeof x> => x !== null);
  valid.sort((a, b) =>
    by === 'memory'
      ? b.parsed.memoryUsedBytes - a.parsed.memoryUsedBytes
      : b.parsed.cpuPercent - a.parsed.cpuPercent,
  );

  const lines = valid.slice(0, limit).map((item, idx) => {
    const s = item.parsed;
    return `${idx + 1}. \`${item.name}\` — CPU **${s.cpuPercent.toFixed(1)}%** · Mem **${formatBytes(s.memoryUsedBytes)}**`;
  });

  const embed = new EmbedBuilder()
    .setTitle(`📊 Top ${Math.min(limit, valid.length)} Containers by ${by === 'memory' ? 'Memory' : 'CPU'}`)
    .setColor(ATLAS_COLORS.info)
    .setDescription(lines.length > 0 ? lines.join('\n') : 'No running containers found.')
    .setTimestamp(new Date())
    .setFooter({ text: 'Includes unmanaged containers (read-only)' });

  await interaction.editReply({ embeds: [embed] });
}

async function handleDockerDf(ctx: OberonContext, interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply();
  const df = await ctx.docker.getSystemDf();

  const images = df.Images ?? [];
  const imagesSize = images.reduce((sum, img) => sum + img.Size, 0);
  const unusedImagesSize = images
    .filter((img) => img.Containers === 0)
    .reduce((sum, img) => sum + img.Size, 0);

  const containersSize = (df.Containers ?? []).reduce((sum, c) => sum + (c.SizeRw ?? 0), 0);
  const volumes = df.Volumes ?? [];
  const volumesSize = volumes.reduce((sum, v) => sum + (v.UsageData?.Size ?? 0), 0);
  const unusedVolumesSize = volumes
    .filter((v) => (v.UsageData?.RefCount ?? 0) === 0)
    .reduce((sum, v) => sum + (v.UsageData?.Size ?? 0), 0);

  const buildCache = df.BuildCache ?? [];
  const buildCacheSize = buildCache.reduce((sum, b) => sum + b.Size, 0);
  const reclaimableBuildCache = buildCache
    .filter((b) => !b.InUse)
    .reduce((sum, b) => sum + b.Size, 0);

  const embed = new EmbedBuilder()
    .setTitle('🐳 Docker Disk Usage')
    .setColor(ATLAS_COLORS.info)
    .addFields(
      {
        name: 'Images',
        value: `Total: **${formatBytes(imagesSize)}** (${images.length}) · Reclaimable: **${formatBytes(unusedImagesSize)}**`,
        inline: false,
      },
      {
        name: 'Containers',
        value: `Writable layers: **${formatBytes(containersSize)}** (${(df.Containers ?? []).length})`,
        inline: false,
      },
      {
        name: 'Volumes',
        value: `Total: **${formatBytes(volumesSize)}** (${volumes.length}) · Unreferenced: **${formatBytes(unusedVolumesSize)}** (never auto-pruned)`,
        inline: false,
      },
      {
        name: 'Build Cache',
        value: `Total: **${formatBytes(buildCacheSize)}** · Reclaimable: **${formatBytes(reclaimableBuildCache)}**`,
        inline: false,
      },
    )
    .setTimestamp(new Date())
    .setFooter({ text: 'Oberon · part of yudistira.dev' });

  await interaction.editReply({ embeds: [embed] });
}

async function handlePrunePrompt(ctx: OberonContext, interaction: ChatInputCommandInteraction): Promise<void> {
  const what = interaction.options.getString('what', true) as 'images' | 'build-cache';
  const df = await ctx.docker.getSystemDf();

  let reclaimable = 0;
  let itemCount = 0;
  if (what === 'images') {
    const unused = (df.Images ?? []).filter((img) => img.Containers === 0);
    itemCount = unused.length;
    reclaimable = unused.reduce((sum, img) => sum + img.Size, 0);
  } else {
    const unused = (df.BuildCache ?? []).filter((b) => !b.InUse);
    itemCount = unused.length;
    reclaimable = unused.reduce((sum, b) => sum + b.Size, 0);
  }

  await sendConfirmationPrompt(interaction, ctx.stateStore, {
    action: 'host.prune',
    commandKey: 'host.prune',
    userId: interaction.user.id,
    message: [
      `🧹 **Prune Docker ${what === 'images' ? 'unused images' : 'build cache'}?**`,
      `Dry run estimate: **${itemCount}** item${itemCount === 1 ? '' : 's'}, freeing up to **${formatBytes(reclaimable)}**.`,
      'Volumes and containers are never pruned.',
    ].join('\n'),
    confirmLabel: `Prune ${what}`,
    confirmStyle: ButtonStyle.Danger,
    payload: { what },
    ttlSeconds: ctx.getEnv().CONFIRM_TIMEOUT_SECONDS,
  });
}

export async function handleConfirmHostPrune(
  ctx: OberonContext,
  interaction: ButtonInteraction,
  payload: Record<string, unknown>,
): Promise<void> {
  const what = payload.what === 'build-cache' ? 'build-cache' : 'images';
  const startMs = Date.now();
  await interaction.update({ content: `🧹 Pruning Docker ${what}…`, components: [] });

  try {
    const result =
      what === 'images' ? await ctx.docker.pruneImages() : await ctx.docker.pruneBuildCache();
    const freed = formatBytes(result.SpaceReclaimed);
    ctx.auditLogger.record({
      userId: interaction.user.id,
      userTag: interaction.user.tag,
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      command: 'host.prune',
      options: { what },
      result: 'ok',
      durationMs: Date.now() - startMs,
      detail: `Freed ${freed}`,
    });
    await ctx.auditLogger.postToChannel(
      `🧹 \`host.prune\` (${what}) by ${interaction.user.tag} freed **${freed}**`,
    );
    await interaction.followUp({
      content: `✅ Pruned Docker ${what}. Space reclaimed: **${freed}**.`,
      ephemeral: false,
    });
  } catch (err) {
    const msg = err instanceof DockerProxyError ? err.friendlyMessage : 'Prune failed';
    ctx.auditLogger.record({
      userId: interaction.user.id,
      userTag: interaction.user.tag,
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      command: 'host.prune',
      options: { what },
      result: 'failed',
      durationMs: Date.now() - startMs,
      detail: msg,
    });
    await interaction.followUp({ embeds: [buildErrorEmbed(msg)], ephemeral: true });
  }
}

export const hostCommand: CommandModule = {
  name: 'host',
  async execute(ctx: OberonContext, interaction: ChatInputCommandInteraction) {
    const sub = interaction.options.getSubcommand(true);
    try {
      if (sub === 'overview') await handleOverview(ctx, interaction);
      else if (sub === 'disk') await handleDisk(ctx, interaction);
      else if (sub === 'top') await handleTop(ctx, interaction);
      else if (sub === 'docker') await handleDockerDf(ctx, interaction);
      else if (sub === 'prune') await handlePrunePrompt(ctx, interaction);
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
};
