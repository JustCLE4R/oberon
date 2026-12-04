import { EmbedBuilder } from 'discord.js';
import { type AtlasMonitorStatus } from '../atlas/types.js';

export const ATLAS_COLORS = {
  up: 0x22c55e,
  degraded: 0xeab308,
  down: 0xef4444,
  unknown: 0x64748b,
  info: 0x7dd3fc,
} as const;

export function statusDotAndWord(status: AtlasMonitorStatus | 'operational' | 'partial' | 'major'): {
  dot: string;
  word: string;
  color: number;
} {
  switch (status) {
    case 'up':
    case 'operational':
      return { dot: '🟢', word: status === 'operational' ? 'Operational' : 'Up', color: ATLAS_COLORS.up };
    case 'degraded':
    case 'partial':
      return { dot: '🟡', word: status === 'partial' ? 'Partial outage' : 'Degraded', color: ATLAS_COLORS.degraded };
    case 'down':
    case 'major':
      return { dot: '🔴', word: status === 'major' ? 'Major outage' : 'Down', color: ATLAS_COLORS.down };
    default:
      return { dot: '⚪', word: status === 'paused' ? 'Paused' : 'Unknown', color: ATLAS_COLORS.unknown };
  }
}

export function discordTimestamp(dateOrUnixSec: Date | string | number, style: 'R' | 'f' = 'R'): string {
  let unixSec: number;
  if (typeof dateOrUnixSec === 'number') {
    unixSec = dateOrUnixSec > 1e12 ? Math.floor(dateOrUnixSec / 1000) : Math.floor(dateOrUnixSec);
  } else {
    const d = typeof dateOrUnixSec === 'string' ? new Date(dateOrUnixSec) : dateOrUnixSec;
    const ms = d.getTime();
    unixSec = Number.isFinite(ms) ? Math.floor(ms / 1000) : Math.floor(Date.now() / 1000);
  }
  return `<t:${unixSec}:${style}>`;
}

export function buildErrorEmbed(message: string): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(ATLAS_COLORS.down)
    .setDescription(`❌ ${message}`)
    .setTimestamp(new Date());
}

export function buildInfoEmbed(title: string, description?: string): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setTitle(title)
    .setColor(ATLAS_COLORS.info)
    .setTimestamp(new Date())
    .setFooter({ text: 'Oberon · part of yudistira.dev' });
  if (description) {
    embed.setDescription(description);
  }
  return embed;
}
