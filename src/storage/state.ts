import crypto from 'node:crypto';
import type Database from 'better-sqlite3';

export interface PersistentLockdownState {
  locked: boolean;
  reason?: string;
  lockedById?: string;
  lockedByTag?: string;
  lockedAt?: number;
}

export interface ConfirmTokenRecord {
  token: string;
  userId: string;
  action: string;
  payload: Record<string, unknown>;
  createdAt: number;
  expiresAt: number;
}

export class StateStore {
  private readonly db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
  }

  public getLockdown(): PersistentLockdownState {
    const row = this.db
      .prepare('SELECT value FROM bot_state WHERE key = ?')
      .get('lockdown') as { value: string } | undefined;

    if (!row) {
      return { locked: false };
    }

    try {
      const parsed = JSON.parse(row.value) as PersistentLockdownState;
      return parsed.locked ? parsed : { locked: false };
    } catch {
      return { locked: false };
    }
  }

  public setLockdown(state: PersistentLockdownState): void {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO bot_state (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run('lockdown', JSON.stringify(state), now);
  }

  public getJsonState<T>(key: string): T | null {
    const row = this.db
      .prepare('SELECT value FROM bot_state WHERE key = ?')
      .get(key) as { value: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.value) as T;
    } catch {
      return null;
    }
  }

  public setJsonState(key: string, value: unknown): void {
    this.db
      .prepare(
        `INSERT INTO bot_state (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(key, JSON.stringify(value), Date.now());
  }

  public getLastActionTime(cooldownKey: string): number | null {
    const row = this.db
      .prepare('SELECT last_action_at FROM action_cooldowns WHERE key = ?')
      .get(cooldownKey) as { last_action_at: number } | undefined;
    return row ? row.last_action_at : null;
  }

  public recordActionTime(cooldownKey: string, nowMs: number = Date.now()): void {
    this.db
      .prepare(
        `INSERT INTO action_cooldowns (key, last_action_at) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET last_action_at = excluded.last_action_at`,
      )
      .run(cooldownKey, nowMs);
  }

  public countGlobalRestartsLastHour(nowMs: number = Date.now()): number {
    const oneHourAgo = nowMs - 3_600_000;
    const row = this.db
      .prepare('SELECT COUNT(*) as cnt FROM restart_history WHERE timestamp >= ?')
      .get(oneHourAgo) as { cnt: number };
    return row.cnt;
  }

  public recordGlobalRestart(appId: string, userId: string, nowMs: number = Date.now()): void {
    this.db
      .prepare('INSERT INTO restart_history (timestamp, app_id, user_id) VALUES (?, ?, ?)')
      .run(nowMs, appId, userId);
    // Keep table lean by deleting entries older than 7 days
    this.db.prepare('DELETE FROM restart_history WHERE timestamp < ?').run(nowMs - 7 * 86_400_000);
  }

  public createConfirmToken(
    userId: string,
    action: string,
    payload: Record<string, unknown>,
    ttlSeconds: number,
    nowMs: number = Date.now(),
  ): string {
    const token = crypto.randomBytes(12).toString('hex');
    const expiresAt = nowMs + ttlSeconds * 1000;
    this.db
      .prepare(
        `INSERT INTO confirm_tokens (token, user_id, action, payload_json, created_at, expires_at, used_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL)`,
      )
      .run(token, userId, action, JSON.stringify(payload), nowMs, expiresAt);

    // Purge long-expired tokens
    this.db.prepare('DELETE FROM confirm_tokens WHERE expires_at < ?').run(nowMs - 86_400_000);
    return token;
  }

  public consumeConfirmToken(
    token: string,
    nowMs: number = Date.now(),
    expectedUserId?: string,
  ):
    | { ok: true; record: ConfirmTokenRecord }
    | { ok: false; reason: 'NOT_FOUND' | 'EXPIRED' | 'ALREADY_USED' | 'WRONG_USER' } {
    const tx = this.db.transaction(() => {
      const row = this.db
        .prepare(
          'SELECT token, user_id, action, payload_json, created_at, expires_at, used_at FROM confirm_tokens WHERE token = ?',
        )
        .get(token) as
        | {
            token: string;
            user_id: string;
            action: string;
            payload_json: string;
            created_at: number;
            expires_at: number;
            used_at: number | null;
          }
        | undefined;

      if (!row) {
        return { ok: false as const, reason: 'NOT_FOUND' as const };
      }
      if (expectedUserId && row.user_id !== expectedUserId) {
        return { ok: false as const, reason: 'WRONG_USER' as const };
      }
      if (row.used_at !== null) {
        return { ok: false as const, reason: 'ALREADY_USED' as const };
      }
      if (row.expires_at < nowMs) {
        return { ok: false as const, reason: 'EXPIRED' as const };
      }

      const update = this.db
        .prepare('UPDATE confirm_tokens SET used_at = ? WHERE token = ? AND used_at IS NULL')
        .run(nowMs, token);

      if (update.changes !== 1) {
        return { ok: false as const, reason: 'ALREADY_USED' as const };
      }

      return {
        ok: true as const,
        record: {
          token: row.token,
          userId: row.user_id,
          action: row.action,
          payload: JSON.parse(row.payload_json) as Record<string, unknown>,
          createdAt: row.created_at,
          expiresAt: row.expires_at,
        },
      };
    });

    return tx();
  }
}
