import crypto from 'node:crypto';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type ButtonInteraction,
  type EmbedBuilder,
} from 'discord.js';

interface PageEntry {
  userId: string;
  commandKey: string;
  pages: EmbedBuilder[];
  expiresAt: number;
}

export class PaginationStore {
  private readonly entries = new Map<string, PageEntry>();
  private readonly ttlMs: number;

  constructor(ttlMs: number = 300_000) {
    this.ttlMs = ttlMs;
  }

  public create(userId: string, commandKey: string, pages: EmbedBuilder[]): {
    sessionId: string;
    embed: EmbedBuilder;
    components: ActionRowBuilder<ButtonBuilder>[];
  } {
    this.cleanup();
    const sessionId = crypto.randomBytes(8).toString('hex');
    this.entries.set(sessionId, {
      userId,
      commandKey,
      pages,
      expiresAt: Date.now() + this.ttlMs,
    });

    return {
      sessionId,
      embed: pages[0]!,
      components: pages.length > 1 ? [this.buildRow(sessionId, 0, pages.length)] : [],
    };
  }

  public getSession(sessionId: string): PageEntry | null {
    const entry = this.entries.get(sessionId);
    if (!entry) return null;
    if (entry.expiresAt < Date.now()) {
      this.entries.delete(sessionId);
      return null;
    }
    return entry;
  }

  public async handleButton(interaction: ButtonInteraction, sessionId: string, targetPage: number): Promise<void> {
    const entry = this.getSession(sessionId);
    if (!entry) {
      await interaction.reply({ content: 'This page view has expired. Run the command again.', ephemeral: true });
      return;
    }
    if (interaction.user.id !== entry.userId) {
      await interaction.reply({ content: 'Only the caller can turn pages on this view.', ephemeral: true });
      return;
    }

    const clamped = Math.max(0, Math.min(entry.pages.length - 1, targetPage));
    await interaction.update({
      embeds: [entry.pages[clamped]!],
      components: [this.buildRow(sessionId, clamped, entry.pages.length)],
    });
  }

  private buildRow(sessionId: string, page: number, total: number): ActionRowBuilder<ButtonBuilder> {
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`page:${sessionId}:${Math.max(0, page - 1)}:prev`)
        .setLabel('◀')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page <= 0),
      new ButtonBuilder()
        .setCustomId(`page:${sessionId}:${page}:info`)
        .setLabel(`${page + 1} / ${total}`)
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true),
      new ButtonBuilder()
        .setCustomId(`page:${sessionId}:${Math.min(total - 1, page + 1)}:next`)
        .setLabel('▶')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page >= total - 1),
    );
  }

  private cleanup(): void {
    const now = Date.now();
    for (const [id, entry] of this.entries.entries()) {
      if (entry.expiresAt < now) {
        this.entries.delete(id);
      }
    }
  }
}

export function parsePageCustomId(
  customId: string,
): { sessionId: string; page: number } | null {
  const match = /^page:([a-f0-9]{16}):(\d+):(prev|next|info)$/.exec(customId);
  if (!match || match[3] === 'info') return null;
  return {
    sessionId: match[1]!,
    page: Number(match[2]),
  };
}
