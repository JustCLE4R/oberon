import { describe, expect, it } from 'vitest';
import { buildSummaryReport } from '../../src/report/builder.js';

describe('buildSummaryReport', () => {
  it('builds full summary report with uptime, incidents, actions, spontaneous restarts, disk delta, and top memory', () => {
    const report = buildSummaryReport({
      period: '24h',
      nowMs: 1_700_000_000_000,
      atlasStatus: {
        overall: 'operational',
        monitors: [
          { id: 'rhea-api', name: 'Rhea API', group: 'Core', status: 'up', uptime24h: 99.5, public: true },
          { id: 'charon', name: 'Charon', group: 'Bots', status: 'up', uptime24h: 100, public: true },
        ],
      },
      atlasIncidents: [
        {
          id: '1',
          monitorId: 'rhea-api',
          monitorName: 'Rhea API',
          startedAt: '2026-12-03T12:00:00Z',
          endedAt: '2026-12-03T12:05:00Z',
          durationSeconds: 300,
        },
      ],
      auditEntries: [
        {
          id: 1,
          timestamp: 1_699_990_000_000,
          userId: 'u1',
          userTag: 'dimas',
          guildId: 'g1',
          channelId: 'c1',
          command: 'app.restart',
          appId: 'rhea',
          optionsJson: '{}',
          result: 'ok',
          durationMs: 4000,
          reason: null,
          detail: null,
        },
      ],
      dockerEvents: [
        {
          Action: 'die',
          time: 1_699_950_000,
          Actor: { Attributes: { name: 'jellyfin', exitCode: '137' } },
        },
      ],
      disks: [
        {
          mountPath: '/host/mnt/data',
          displayPath: '/mnt/data',
          totalBytes: 1000,
          usedBytes: 820,
          freeBytes: 180,
          usedPercent: 82,
        },
      ],
      previousDiskSnapshot: { '/mnt/data': 80 },
      topMemoryContainers: [
        { name: 'jellyfin', memoryUsedBytes: 500_000_000 },
        { name: 'tools-backend', memoryUsedBytes: 300_000_000 },
        { name: 'atlas', memoryUsedBytes: 150_000_000 },
        { name: 'charon', memoryUsedBytes: 90_000_000 },
      ],
      diskWarnPercent: 80,
    });

    expect(report.missingParts).toEqual([]);
    expect(report.hasAlerts).toBe(true);
    expect(report.nextDiskSnapshot).toEqual({ '/mnt/data': 82 });
    const fields = Object.fromEntries(report.sections.map((s) => [s.name, s.value]));
    expect(fields.Uptime).toContain('Rhea API');
    expect(fields['Spontaneous Restarts']).toContain('jellyfin');
    expect(fields['Disk Usage']).toContain('+2.0% vs prev');
    expect(fields['Top Memory Containers']).not.toContain('charon');
  });

  it('degrades cleanly and reports missing sections when Atlas and Docker are unavailable', () => {
    const report = buildSummaryReport({
      period: '7d',
      nowMs: Date.now(),
      atlasStatus: null,
      atlasIncidents: null,
      auditEntries: [],
      dockerEvents: null,
      disks: [],
      previousDiskSnapshot: null,
      topMemoryContainers: null,
      diskWarnPercent: 80,
    });

    expect(report.missingParts.length).toBe(5);
    const missing = report.sections.find((s) => s.name === 'Missing Sections');
    expect(missing?.value).toContain('Atlas status');
    expect(missing?.value).toContain('Docker events');
  });
});
