import { describe, expect, it } from 'vitest';
import {
  formatBytes,
  formatDurationSeconds,
  parseDurationSeconds,
  renderProgressBar,
  renderSparkline,
} from '../../src/core/duration.js';

describe('duration & formatting helpers', () => {
  it('parses valid durations and rejects invalid ones', () => {
    expect(parseDurationSeconds('5m')).toBe(300);
    expect(parseDurationSeconds('1h')).toBe(3600);
    expect(parseDurationSeconds('24h')).toBe(86400);
    expect(parseDurationSeconds('7d')).toBe(604800);
    expect(parseDurationSeconds('0m')).toBeNull();
    expect(parseDurationSeconds('abc')).toBeNull();
  });

  it('formats durations, bytes, sparklines, and bars', () => {
    expect(formatDurationSeconds(45)).toBe('45s');
    expect(formatDurationSeconds(125)).toBe('2m 5s');
    expect(formatDurationSeconds(3660)).toBe('1h 1m');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1024 * 1024 * 2.5)).toBe('2.50 MB');
    expect(renderSparkline([10, 20, 40, 80])).toBe('▁▂▄█');
    expect(renderSparkline([])).toBe('—');
    expect(renderProgressBar(50, 10)).toBe('█████░░░░░');
  });
});
