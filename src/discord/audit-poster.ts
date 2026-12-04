import { type Client } from 'discord.js';
import { type Logger } from 'pino';
import { type EnvConfig } from '../config/env.js';
import { type AuditInsertInput, type AuditResultStatus, type AuditStore } from '../storage/audit.js';

export class AuditLogger {
  constructor(
    private readonly auditStore: AuditStore,
    private readonly getEnv: () => EnvConfig,
    private readonly client: Client | null,
    private readonly logger: Logger,
  ) {}

  public record(entry: AuditInsertInput): number {
    return this.auditStore.insert(entry);
  }

  public update(id: number, result: AuditResultStatus, durationMs: number, detail?: string | null): void {
    this.auditStore.updateResult(id, result, durationMs, detail);
  }

  public async postToChannel(line: string): Promise<void> {
    const env = this.getEnv();
    if (!env.AUDIT_CHANNEL_ID || !this.client) return;

    try {
      const channel = await this.client.channels.fetch(env.AUDIT_CHANNEL_ID);
      if (channel && channel.isTextBased() && 'send' in channel) {
        await channel.send({ content: line.slice(0, 1950) });
      }
    } catch (err) {
      this.logger.warn({ err, channelId: env.AUDIT_CHANNEL_ID }, 'Failed to post to #ops-log');
    }
  }
}
