import { describe, expect, it } from 'vitest';
import { formatWatchDisplayPath } from '../../src/host/disk.js';
import { parseProcLoadAvg, parseProcMemInfo, parseProcUptime } from '../../src/host/proc.js';

describe('host proc & disk parsers', () => {
  it('parses /proc/uptime, /proc/loadavg, and /proc/meminfo', () => {
    expect(parseProcUptime('123456.78 987654.32\n')).toBe(123456);
    expect(parseProcUptime('invalid')).toBeNull();

    expect(parseProcLoadAvg('0.42 0.35 0.28 1/312 12345\n')).toEqual({
      load1: 0.42,
      load5: 0.35,
      load15: 0.28,
    });
    expect(parseProcLoadAvg('0.42')).toBeNull();

    const mem = parseProcMemInfo(
      [
        'MemTotal:       16384000 kB',
        'MemFree:         2000000 kB',
        'MemAvailable:    8192000 kB',
        'SwapTotal:       2097152 kB',
        'SwapFree:        1048576 kB',
      ].join('\n'),
    );
    expect(mem).not.toBeNull();
    expect(mem?.usedPercent).toBeCloseTo(50, 1);
    expect(mem?.swapUsedBytes).toBe(1048576 * 1024);
  });

  it('formats watched mount display paths cleanly', () => {
    expect(formatWatchDisplayPath('/host/root')).toBe('/');
    expect(formatWatchDisplayPath('/host/mnt/data')).toBe('/mnt/data');
    expect(formatWatchDisplayPath('/custom/path')).toBe('/custom/path');
  });
});
