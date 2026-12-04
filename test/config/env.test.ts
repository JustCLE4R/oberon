import { describe, expect, it } from 'vitest';
import {
  ConfigValidationError,
  collectSecretValues,
  getEnabledIntegrations,
  parseEnv,
} from '../../src/config/env.js';

const VALID_BASE_ENV: Record<string, string> = {
  DISCORD_TOKEN: 'discord-secret-token-value',
  ALLOWED_GUILD_IDS: '123456789012345678',
  ALLOWED_CHANNEL_IDS: '223456789012345678',
  OPERATOR_ROLE_IDS: '323456789012345678',
  OWNER_USER_IDS: '423456789012345678',
};

describe('parseEnv', () => {
  it('parses valid required env and applies defaults', () => {
    const cfg = parseEnv(VALID_BASE_ENV);
    expect(cfg.ALLOWED_GUILD_IDS).toEqual(['123456789012345678']);
    expect(cfg.VIEWER_ROLE_IDS).toEqual([]);
    expect(cfg.READ_ONLY).toBe(false);
    expect(cfg.CONFIRM_TIMEOUT_SECONDS).toBe(60);
    expect(cfg.GLOBAL_RESTART_LIMIT_PER_HOUR).toBe(10);
    expect(cfg.DISK_WARN_PERCENT).toBe(80);
    expect(cfg.DISK_FAIL_PERCENT).toBe(90);
    expect(cfg.REPORT_TIME).toBe('08:00');
    expect(cfg.REPORT_TIMEZONE).toBe('Asia/Jakarta');
  });

  it('names invalid fields and never leaks secret values on error', () => {
    const secret = 'SUPER_SECRET_BOT_TOKEN_999';
    try {
      parseEnv({
        DISCORD_TOKEN: secret,
        ALLOWED_GUILD_IDS: 'not-a-snowflake',
        ALLOWED_CHANNEL_IDS: '223456789012345678',
        OPERATOR_ROLE_IDS: '323456789012345678',
        OWNER_USER_IDS: '423456789012345678',
      });
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigValidationError);
      const msg = (err as Error).message;
      expect(msg).toContain('ALLOWED_GUILD_IDS');
      expect(msg).not.toContain(secret);
    }
  });

  it('allows empty OPERATOR_ROLE_IDS (owners only)', () => {
    const { OPERATOR_ROLE_IDS: _omit, ...withoutOperators } = VALID_BASE_ENV;
    expect(parseEnv(withoutOperators).OPERATOR_ROLE_IDS).toEqual([]);
    expect(parseEnv({ ...VALID_BASE_ENV, OPERATOR_ROLE_IDS: '' }).OPERATOR_ROLE_IDS).toEqual([]);
  });

  it('rejects a guild ID (@everyone) in OPERATOR_ROLE_IDS', () => {
    expect(() =>
      parseEnv({ ...VALID_BASE_ENV, OPERATOR_ROLE_IDS: VALID_BASE_ENV.ALLOWED_GUILD_IDS }),
    ).toThrow(/OPERATOR_ROLE_IDS/);
  });

  it('rejects DISK_FAIL_PERCENT <= DISK_WARN_PERCENT', () => {
    expect(() =>
      parseEnv({
        ...VALID_BASE_ENV,
        DISK_WARN_PERCENT: '85',
        DISK_FAIL_PERCENT: '85',
      }),
    ).toThrow(ConfigValidationError);
  });

  it('requires REPORT_CHANNEL_ID when REPORT_ENABLED=true', () => {
    expect(() =>
      parseEnv({
        ...VALID_BASE_ENV,
        REPORT_ENABLED: 'true',
      }),
    ).toThrow(/REPORT_CHANNEL_ID/);
  });

  it('rejects invalid timezone and invalid REDACT_PATTERNS regex', () => {
    expect(() =>
      parseEnv({
        ...VALID_BASE_ENV,
        REPORT_TIMEZONE: 'Mars/Olympus',
      }),
    ).toThrow(/REPORT_TIMEZONE/);

    expect(() =>
      parseEnv({
        ...VALID_BASE_ENV,
        REDACT_PATTERNS: '[unclosed-regex',
      }),
    ).toThrow(/REDACT_PATTERNS/);
  });

  it('collects secrets and detects enabled integrations', () => {
    const cfg = parseEnv({
      ...VALID_BASE_ENV,
      JELLYFIN_URL: 'http://jellyfin:8096',
      JELLYFIN_API_KEY: 'jf-key-1234',
      MC_HOST: 'mc.local',
    });
    expect(collectSecretValues(cfg)).toEqual(['discord-secret-token-value', 'jf-key-1234']);
    expect(getEnabledIntegrations(cfg)).toEqual({
      jellyfin: true,
      arr: false,
      minecraft: true,
      cloudflare: false,
    });
  });
});
