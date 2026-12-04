export class UserRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly maxCommands: number;
  private readonly windowMs: number;

  constructor(maxCommands: number = 5, windowMs: number = 10_000) {
    this.maxCommands = maxCommands;
    this.windowMs = windowMs;
  }

  public checkAndRecord(userId: string, nowMs: number = Date.now()): { allowed: boolean; retryAfterSeconds: number } {
    const cutoff = nowMs - this.windowMs;
    const existing = this.hits.get(userId) ?? [];
    const active = existing.filter((ts) => ts > cutoff);

    if (active.length >= this.maxCommands) {
      const oldest = active[0]!;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000));
      this.hits.set(userId, active);
      return { allowed: false, retryAfterSeconds };
    }

    active.push(nowMs);
    this.hits.set(userId, active);
    return { allowed: true, retryAfterSeconds: 0 };
  }

  public reset(userId?: string): void {
    if (userId) {
      this.hits.delete(userId);
    } else {
      this.hits.clear();
    }
  }
}

export interface InFlightAction {
  appId: string;
  action: 'restart' | 'start' | 'stop';
  startedByTag: string;
  startedAtMs: number;
}

export class InFlightTracker {
  private readonly active = new Map<string, InFlightAction>();

  public tryAcquire(appId: string, action: 'restart' | 'start' | 'stop', startedByTag: string, nowMs: number = Date.now()): { ok: true } | { ok: false; current: InFlightAction } {
    const current = this.active.get(appId);
    if (current) {
      return { ok: false, current };
    }
    this.active.set(appId, {
      appId,
      action,
      startedByTag,
      startedAtMs: nowMs,
    });
    return { ok: true };
  }

  public release(appId: string): void {
    this.active.delete(appId);
  }

  public get(appId: string): InFlightAction | undefined {
    return this.active.get(appId);
  }
}
