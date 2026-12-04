import { describe, expect, it } from 'vitest';
import { InFlightTracker, UserRateLimiter } from '../../src/core/ratelimit.js';

describe('rate limiting & concurrency lock', () => {
  it('limits users to 5 commands per 10 seconds', () => {
    const limiter = new UserRateLimiter(5, 10_000);
    for (let i = 0; i < 5; i += 1) {
      expect(limiter.checkAndRecord('u1', 1000 + i * 100).allowed).toBe(true);
    }
    const sixth = limiter.checkAndRecord('u1', 2000);
    expect(sixth.allowed).toBe(false);
    expect(sixth.retryAfterSeconds).toBeGreaterThan(0);

    // After window slides past 11000ms
    expect(limiter.checkAndRecord('u1', 12_000).allowed).toBe(true);
  });

  it('prevents concurrent actions on the same app', () => {
    const tracker = new InFlightTracker();
    expect(tracker.tryAcquire('rhea', 'restart', 'dimas')).toEqual({ ok: true });
    const second = tracker.tryAcquire('rhea', 'restart', 'other');
    expect(second.ok).toBe(false);
    tracker.release('rhea');
    expect(tracker.tryAcquire('rhea', 'restart', 'other')).toEqual({ ok: true });
  });
});
