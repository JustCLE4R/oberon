import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AuditStore } from '../../src/storage/audit.js';
import { OberonDatabase } from '../../src/storage/db.js';
import { StateStore } from '../../src/storage/state.js';

describe('SQLite storage (audit, lockdown persistence, confirm tokens)', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('persists lockdown across database reopen', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oberon-db-'));
    tempDirs.push(dir);
    const dbPath = path.join(dir, 'oberon.db');

    const db1 = new OberonDatabase(dbPath);
    const state1 = new StateStore(db1.db);
    state1.setLockdown({
      locked: true,
      reason: 'suspected token leak',
      lockedById: '123',
      lockedByTag: 'dimas',
      lockedAt: Date.now(),
    });
    db1.close();

    const db2 = new OberonDatabase(dbPath);
    const state2 = new StateStore(db2.db);
    expect(state2.getLockdown()).toMatchObject({
      locked: true,
      reason: 'suspected token leak',
      lockedByTag: 'dimas',
    });
    db2.close();
  });

  it('inserts, queries, and prunes audit entries older than 400 days', () => {
    const db = new OberonDatabase(':memory:');
    const audit = new AuditStore(db.db);
    const now = Date.now();
    const oldTs = now - 405 * 86_400_000;

    audit.insert({
      timestamp: oldTs,
      userId: 'u1',
      userTag: 'dimas',
      guildId: 'g1',
      channelId: 'c1',
      command: 'app.restart',
      appId: 'rhea',
      result: 'ok',
      durationMs: 1200,
    });
    audit.insert({
      timestamp: now - 1000,
      userId: 'u2',
      userTag: 'ops',
      guildId: 'g1',
      channelId: 'c1',
      command: 'app.logs',
      appId: 'charon',
      result: 'ok',
      durationMs: 200,
    });

    const pruned = audit.pruneOld(now, 400);
    expect(pruned).toBe(1);
    const remaining = audit.query({ limit: 10 });
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.appId).toBe('charon');
    db.close();
  });

  it('enforces single-use, user ownership, and expiry on confirm tokens', () => {
    const db = new OberonDatabase(':memory:');
    const state = new StateStore(db.db);
    const now = 1_000_000;

    const token = state.createConfirmToken('owner-1', 'app.restart', { appId: 'rhea' }, 60, now);

    // Wrong user cannot consume or burn the token
    expect(state.consumeConfirmToken(token, now + 1000, 'other-user')).toEqual({
      ok: false,
      reason: 'WRONG_USER',
    });

    // Right user consumes once
    const first = state.consumeConfirmToken(token, now + 2000, 'owner-1');
    expect(first.ok).toBe(true);

    // Second click fails with ALREADY_USED
    expect(state.consumeConfirmToken(token, now + 3000, 'owner-1')).toEqual({
      ok: false,
      reason: 'ALREADY_USED',
    });

    // Expired token fails with EXPIRED
    const expiredToken = state.createConfirmToken('owner-1', 'app.stop', { appId: 'rhea' }, 10, now);
    expect(state.consumeConfirmToken(expiredToken, now + 20_000, 'owner-1')).toEqual({
      ok: false,
      reason: 'EXPIRED',
    });

    db.close();
  });
});
