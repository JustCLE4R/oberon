import { afterEach, describe, expect, it, vi } from 'vitest';
import { AtlasClient, AtlasError } from '../../src/atlas/client.js';

describe('AtlasClient', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns friendly AtlasError on HTTP errors, bad JSON, connection failure, or timeout', async () => {
    // 1. Bad JSON
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{not-valid-json', { status: 200 })),
    );
    const client = new AtlasClient('http://atlas.local:3000', 1000);
    await expect(client.getStatus()).rejects.toThrow(AtlasError);
    await expect(client.getStatus()).rejects.toThrow(/invalid JSON/);

    // 2. HTTP 502
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Bad Gateway', { status: 502 })),
    );
    await expect(client.getStatus()).rejects.toThrow(/HTTP 502/);

    // 3. TimeoutError
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const err = new Error('The operation was aborted due to timeout');
        err.name = 'TimeoutError';
        throw err;
      }),
    );
    await expect(client.getStatus()).rejects.toThrow(/timed out/);

    // 4. Connection failure
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );
    await expect(client.getStatus()).rejects.toThrow(/connection failed/);
  });
});

// Shapes copied from a live Atlas instance (/api/v1/status, /incidents, /monitors/:id/history).
describe('AtlasClient with real Atlas response shapes', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const stubJson = (body: unknown) =>
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })));

  it('reads monitor state, nested uptime and lastChangedAt from /status', async () => {
    stubJson({
      overall: 'operational',
      updatedAt: '2026-12-04T07:32:17.516Z',
      showResponseTimes: true,
      monitors: [
        {
          id: 'rhea-api',
          name: 'API',
          group: 'Rhea',
          kind: 'http',
          state: 'up',
          lastCheckedAt: '2026-12-04T07:32:05.447Z',
          lastChangedAt: '2026-12-03T21:02:42.986Z',
          latencyMs: 120,
          uptime: { h24: 99.22, d7: 99.27, d30: 99.27, d90: 99.27 },
          bars90d: [],
          sparkline24h: [{ timestamp: '2026-12-03T07:33:07.360Z', latencyMs: 127, state: 'up' }],
        },
        { id: 'charon', name: 'Voice bot', group: 'Charon', kind: 'http', state: 'down', uptime: {} },
      ],
      recentIncidents: [],
    });
    const status = await new AtlasClient('http://atlas.local:3000', 1000).getStatus();
    expect(status.overall).toBe('operational');
    expect(status.monitors[0]).toMatchObject({
      id: 'rhea-api',
      status: 'up',
      uptime24h: 99.22,
      uptime7d: 99.27,
      uptime30d: 99.27,
      uptime90d: 99.27,
      latencyMs: 120,
      since: '2026-12-03T21:02:42.986Z',
    });
    expect(status.monitors[1]?.status).toBe('down');
  });

  it('reads initialError from /incidents and state from history points', async () => {
    stubJson({
      days: 7,
      incidents: [
        {
          id: 10,
          monitorId: 'charon',
          monitorName: 'Voice bot',
          monitorGroup: 'Charon',
          startedAt: '2026-12-03T20:54:07.204Z',
          endedAt: '2026-12-03T21:03:00.632Z',
          durationSeconds: 533,
          ongoing: false,
          initialError: 'Unexpected HTTP 503',
        },
      ],
    });
    const client = new AtlasClient('http://atlas.local:3000', 1000);
    const incidents = await client.getIncidents(7);
    expect(incidents[0]).toMatchObject({ id: '10', monitorId: 'charon', error: 'Unexpected HTTP 503' });

    stubJson({
      monitorId: 'rhea-api',
      range: '24h',
      bars: [{ date: '2026-12-04', state: 'up', uptimePct: 100, checks: 453, failures: 0, incidents: 0 }],
      points: [{ timestamp: '2026-12-03T07:33:47.956Z', latencyMs: 155, state: 'down' }],
    });
    const history = await client.getMonitorHistory('rhea-api');
    expect(history.points[0]).toMatchObject({ status: 'down', latencyMs: 155 });
  });
});
