import { describe, expect, it } from 'vitest';
import { evaluateActionCooldown } from '../../src/core/cooldown.js';

describe('evaluateActionCooldown', () => {
  it('allows action when outside cooldown and under global limit', () => {
    const res = evaluateActionCooldown({
      lastActionMs: 1_000,
      cooldownSeconds: 120,
      recentGlobalRestartsLastHour: 3,
      globalRestartLimitPerHour: 10,
      nowMs: 200_000,
    });
    expect(res).toEqual({ allowed: true });
  });

  it('rejects when per-app cooldown is active or global hourly limit is reached', () => {
    const cd = evaluateActionCooldown({
      lastActionMs: 100_000,
      cooldownSeconds: 120,
      recentGlobalRestartsLastHour: 1,
      globalRestartLimitPerHour: 10,
      nowMs: 150_000,
    });
    expect(cd).toMatchObject({ allowed: false, reason: 'APP_COOLDOWN', retryAfterSeconds: 70 });

    const global = evaluateActionCooldown({
      lastActionMs: null,
      cooldownSeconds: 120,
      recentGlobalRestartsLastHour: 10,
      globalRestartLimitPerHour: 10,
      nowMs: 150_000,
    });
    expect(global).toMatchObject({ allowed: false, reason: 'GLOBAL_LIMIT' });
  });
});
