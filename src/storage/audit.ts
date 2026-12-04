import type Database from 'better-sqlite3';

export type AuditResultStatus = 'started' | 'ok' | 'warn' | 'failed' | 'refused';

export interface AuditInsertInput {
  timestamp?: number;
  userId: string;
  userTag: string;
  guildId: string | null;
  channelId: string | null;
  command: string;
  appId?: string | null;
  options?: Record<string, unknown>;
  result: AuditResultStatus;
  durationMs: number;
  reason?: string | null;
  detail?: string | null;
}

export interface AuditEntry {
  id: number;
  timestamp: number;
  userId: string;
  userTag: string;
  guildId: string | null;
  channelId: string | null;
  command: string;
  appId: string | null;
  optionsJson: string;
  result: AuditResultStatus;
  durationMs: number;
  reason: string | null;
  detail: string | null;
}

export interface AuditQueryOptions {
  limit?: number;
  userId?: string;
  appId?: string;
  sinceMs?: number;
  commands?: string[];
}

export const AUDIT_RETENTION_DAYS = 400;

export class AuditStore {
  private readonly db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
  }

  public insert(entry: AuditInsertInput): number {
    const stmt = this.db.prepare(`
      INSERT INTO audit_log (
        timestamp, user_id, user_tag, guild_id, channel_id,
        command, app_id, options_json, result, duration_ms, reason, detail
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const info = stmt.run(
      entry.timestamp ?? Date.now(),
      entry.userId,
      entry.userTag,
      entry.guildId,
      entry.channelId,
      entry.command,
      entry.appId ?? null,
      JSON.stringify(entry.options ?? {}),
      entry.result,
      Math.max(0, Math.round(entry.durationMs)),
      entry.reason ?? null,
      entry.detail ?? null,
    );
    return Number(info.lastInsertRowid);
  }

  public updateResult(
    id: number,
    result: AuditResultStatus,
    durationMs: number,
    detail?: string | null,
  ): void {
    this.db
      .prepare('UPDATE audit_log SET result = ?, duration_ms = ?, detail = ? WHERE id = ?')
      .run(result, Math.max(0, Math.round(durationMs)), detail ?? null, id);
  }

  public query(options: AuditQueryOptions = {}): AuditEntry[] {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (options.userId) {
      conditions.push('user_id = ?');
      params.push(options.userId);
    }
    if (options.appId) {
      conditions.push('app_id = ?');
      params.push(options.appId);
    }
    if (options.sinceMs !== undefined) {
      conditions.push('timestamp >= ?');
      params.push(options.sinceMs);
    }
    if (options.commands && options.commands.length > 0) {
      const placeholders = options.commands.map(() => '?').join(', ');
      conditions.push(`command IN (${placeholders})`);
      params.push(...options.commands);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.min(100, Math.max(1, options.limit ?? 20));
    params.push(limit);

    const rows = this.db
      .prepare(
        `SELECT id, timestamp, user_id, user_tag, guild_id, channel_id,
                command, app_id, options_json, result, duration_ms, reason, detail
         FROM audit_log ${where}
         ORDER BY timestamp DESC, id DESC
         LIMIT ?`,
      )
      .all(...params) as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      id: Number(row.id),
      timestamp: Number(row.timestamp),
      userId: String(row.user_id),
      userTag: String(row.user_tag),
      guildId: row.guild_id ? String(row.guild_id) : null,
      channelId: row.channel_id ? String(row.channel_id) : null,
      command: String(row.command),
      appId: row.app_id ? String(row.app_id) : null,
      optionsJson: String(row.options_json),
      result: String(row.result) as AuditResultStatus,
      durationMs: Number(row.duration_ms),
      reason: row.reason ? String(row.reason) : null,
      detail: row.detail ? String(row.detail) : null,
    }));
  }

  public pruneOld(nowMs: number = Date.now(), retentionDays: number = AUDIT_RETENTION_DAYS): number {
    const cutoff = nowMs - retentionDays * 86_400_000;
    const info = this.db.prepare('DELETE FROM audit_log WHERE timestamp < ?').run(cutoff);
    return info.changes;
  }
}
