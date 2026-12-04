export interface CooldownCheckInput {
  lastActionMs: number | null;
  cooldownSeconds: number;
  recentGlobalRestartsLastHour: number;
  globalRestartLimitPerHour: number;
  nowMs?: number;
}

export type CooldownDecision =
  | { allowed: true }
  | {
      allowed: false;
      reason: 'APP_COOLDOWN' | 'GLOBAL_LIMIT';
      retryAfterSeconds: number;
      message: string;
    };

export function evaluateActionCooldown(input: CooldownCheckInput): CooldownDecision {
  const now = input.nowMs ?? Date.now();

  if (input.recentGlobalRestartsLastHour >= input.globalRestartLimitPerHour) {
    return {
      allowed: false,
      reason: 'GLOBAL_LIMIT',
      retryAfterSeconds: 60,
      message: `Global hourly restart limit (${input.globalRestartLimitPerHour}/hour) has been reached. Try again later.`,
    };
  }

  if (input.lastActionMs !== null && input.cooldownSeconds > 0) {
    const elapsedMs = now - input.lastActionMs;
    const cooldownMs = input.cooldownSeconds * 1000;
    if (elapsedMs < cooldownMs) {
      const remaining = Math.ceil((cooldownMs - elapsedMs) / 1000);
      return {
        allowed: false,
        reason: 'APP_COOLDOWN',
        retryAfterSeconds: remaining,
        message: `Cooldown active. Try again in ${remaining}s.`,
      };
    }
  }

  return { allowed: true };
}
