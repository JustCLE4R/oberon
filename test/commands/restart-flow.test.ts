import { afterEach, describe, expect, it, vi } from 'vitest';
import { AtlasClient } from '../../src/atlas/client.js';
import { type AppActionDeps, executeRestartOrStart } from '../../src/commands/app/restart-runner.js';
import { parseAppsConfig } from '../../src/config/apps.js';
import { parseEnv } from '../../src/config/env.js';
import { InFlightTracker } from '../../src/core/ratelimit.js';
import { AuditLogger } from '../../src/discord/audit-poster.js';
import { DockerProxyClient } from '../../src/docker/client.js';
import { createLogger } from '../../src/logger.js';
import { AuditStore } from '../../src/storage/audit.js';
import { OberonDatabase } from '../../src/storage/db.js';
import { StateStore } from '../../src/storage/state.js';

const baseEnv = parseEnv({
  DISCORD_TOKEN: 'test-token',
  ALLOWED_GUILD_IDS: '123456789012345678',
  ALLOWED_CHANNEL_IDS: '223456789012345678',
  OPERATOR_ROLE_IDS: '323456789012345678',
  OWNER_USER_IDS: '423456789012345678',
  GLOBAL_RESTART_LIMIT_PER_HOUR: '10',
});

const baseApps = parseAppsConfig(`
defaults:
  restartCooldownSeconds: 120
  stopTimeoutSeconds: 5
  healthTimeoutSeconds: 10
  atlasTimeoutSeconds: 10
apps:
  - id: rhea
    name: Rhea
    containers: [tools-backend, tools-gateway]
    restartOrder: [tools-backend, tools-gateway]
    atlasMonitors: [rhea-api, rhea-web]
  - id: atlas
    name: Atlas
    containers: [atlas]
    protect: [stop]
`);

const DOCKER_BASE = 'http://docker-proxy.local:2375';
const ATLAS_BASE = 'http://atlas.local:3000';

describe('restart flow (with fake Docker proxy and fake Atlas)', () => {
  const dbs: OberonDatabase[] = [];

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    for (const d of dbs.splice(0)) d.close();
  });

  function makeDeps(
    apps = baseApps,
    env = baseEnv,
    sleep: (ms: number) => Promise<void> = async () => {},
  ): AppActionDeps {
    const db = new OberonDatabase(':memory:');
    dbs.push(db);
    const auditStore = new AuditStore(db.db);
    const stateStore = new StateStore(db.db);
    const logger = createLogger('silent');
    return {
      getEnv: () => env,
      getAppsConfig: () => apps,
      docker: new DockerProxyClient(DOCKER_BASE, 2000),
      atlas: new AtlasClient(ATLAS_BASE, 2000),
      stateStore,
      auditLogger: new AuditLogger(auditStore, () => env, null, logger),
      inFlight: new InFlightTracker(),
      sleep,
      healthPollIntervalMs: 1,
      atlasPollIntervalMs: 1,
    };
  }

  function stubHttp(
    dockerHandler: (method: string, path: string) => Response,
    atlasHandler: (method: string, path: string) => Response,
  ): void {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.startsWith(DOCKER_BASE)) {
          return dockerHandler(method, url.slice(DOCKER_BASE.length));
        }
        if (url.startsWith(ATLAS_BASE)) {
          return atlasHandler(method, url.slice(ATLAS_BASE.length));
        }
        return new Response('Not found', { status: 404 });
      }),
    );
  }

  it('restarts containers in order, waits for health and Atlas monitors, and records audit + cooldown', async () => {
    const restartedOrder: string[] = [];
    let atlasChecks = 0;

    stubHttp(
      (method, path) => {
        if (method === 'POST' && path.includes('/restart')) {
          const name = path.split('/')[2]!;
          restartedOrder.push(name);
          return new Response(null, { status: 204 });
        }
        if (method === 'GET' && path.endsWith('/json')) {
          const name = path.split('/')[2]!;
          return new Response(
            JSON.stringify({
              Id: name,
              Name: `/${name}`,
              Image: 'sha256:abc',
              RestartCount: 0,
              State: { Status: 'running', Running: true, Health: { Status: 'healthy' } },
            }),
            { status: 200 },
          );
        }
        return new Response(null, { status: 404 });
      },
      (_method, path) => {
        if (path === '/api/v1/status') {
          atlasChecks += 1;
          const apiState = atlasChecks >= 2 ? 'up' : 'down';
          return new Response(
            JSON.stringify({
              overall: apiState === 'up' ? 'operational' : 'major',
              monitors: [
                { id: 'rhea-api', name: 'API', status: apiState },
                { id: 'rhea-web', name: 'Website', status: 'up' },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(null, { status: 404 });
      },
    );

    const deps = makeDeps();
    const updates: string[] = [];
    const outcome = await executeRestartOrStart(
      'restart',
      'rhea',
      undefined,
      'API hung',
      { userId: 'u1', userTag: 'dimas', guildId: 'g1', channelId: 'c1' },
      deps,
      {
        update: async (msg) => {
          updates.push(msg);
        },
      },
    );

    expect(outcome.ok).toBe(true);
    expect(outcome.status).toBe('ok');
    expect(restartedOrder).toEqual(['tools-backend', 'tools-gateway']);
    expect(updates.at(-1)).toContain('Done in');

    // Immediate second restart hits cooldown
    const second = await executeRestartOrStart(
      'restart',
      'rhea',
      undefined,
      undefined,
      { userId: 'u1', userTag: 'dimas', guildId: 'g1', channelId: 'c1' },
      deps,
      { update: async () => {} },
    );
    expect(second.status).toBe('refused');
    expect(second.message).toContain('Cooldown');
  });

  it('stops at the first failed container and skips the remaining containers', async () => {
    const restartedOrder: string[] = [];

    stubHttp(
      (method, path) => {
        if (method === 'POST' && path.includes('/restart')) {
          const name = path.split('/')[2]!;
          restartedOrder.push(name);
          if (name === 'tools-backend') {
            return new Response(null, { status: 500 });
          }
          return new Response(null, { status: 204 });
        }
        return new Response(null, { status: 404 });
      },
      () =>
        new Response(JSON.stringify({ overall: 'operational', monitors: [] }), { status: 200 }),
    );

    const deps = makeDeps();
    const updates: string[] = [];
    const outcome = await executeRestartOrStart(
      'restart',
      'rhea',
      undefined,
      undefined,
      { userId: 'u1', userTag: 'dimas', guildId: 'g1', channelId: 'c1' },
      deps,
      {
        update: async (msg) => {
          updates.push(msg);
        },
      },
    );

    expect(outcome.ok).toBe(false);
    expect(outcome.status).toBe('failed');
    expect(restartedOrder).toEqual(['tools-backend']);
    expect(updates.at(-1)).toContain('tools-gateway` skipped');
  });

  it('returns warn when Atlas monitors time out after containers restart', async () => {
    const fastApps = parseAppsConfig(`
defaults:
  restartCooldownSeconds: 0
  stopTimeoutSeconds: 5
  healthTimeoutSeconds: 10
  atlasTimeoutSeconds: 5
apps:
  - id: rhea
    name: Rhea
    containers: [tools-backend]
    atlasMonitors: [rhea-api]
`);

    stubHttp(
      (method) => {
        if (method === 'POST') return new Response(null, { status: 204 });
        return new Response(
          JSON.stringify({
            Id: 'tools-backend',
            Name: '/tools-backend',
            Image: 'sha256:abc',
            RestartCount: 0,
            State: { Status: 'running', Running: true, Health: { Status: 'healthy' } },
          }),
          { status: 200 },
        );
      },
      () =>
        new Response(
          JSON.stringify({
            overall: 'major',
            monitors: [{ id: 'rhea-api', name: 'API', status: 'down' }],
          }),
          { status: 200 },
        ),
    );

    let fakeNow = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);

    const deps = makeDeps(fastApps, baseEnv, async () => {
      fakeNow += 3000;
    });
    const outcome = await executeRestartOrStart(
      'restart',
      'rhea',
      undefined,
      undefined,
      { userId: 'u1', userTag: 'dimas', guildId: 'g1', channelId: 'c1' },
      deps,
      { update: async () => {} },
    );
    expect(outcome.status).toBe('warn');
  });

  it('uses /api/v1/health for Atlas self-restart and enforces concurrent lock and global limit', async () => {
    let hitHealth = false;
    stubHttp(
      (method) => {
        if (method === 'POST') return new Response(null, { status: 204 });
        return new Response(
          JSON.stringify({
            Id: 'atlas',
            Name: '/atlas',
            Image: 'sha256:abc',
            RestartCount: 0,
            State: { Status: 'running', Running: true, Health: { Status: 'healthy' } },
          }),
          { status: 200 },
        );
      },
      (_method, path) => {
        if (path === '/api/v1/health') {
          hitHealth = true;
          return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
        }
        return new Response(null, { status: 404 });
      },
    );

    const deps = makeDeps();
    const outcome = await executeRestartOrStart(
      'restart',
      'atlas',
      undefined,
      undefined,
      { userId: 'u1', userTag: 'dimas', guildId: 'g1', channelId: 'c1' },
      deps,
      { update: async () => {} },
    );
    expect(outcome.ok).toBe(true);
    expect(hitHealth).toBe(true);

    // Concurrent lock check
    expect(deps.inFlight.tryAcquire('rhea', 'restart', '@alice').ok).toBe(true);
    const blocked = await executeRestartOrStart(
      'restart',
      'rhea',
      undefined,
      undefined,
      { userId: 'u2', userTag: '@bob', guildId: 'g1', channelId: 'c1' },
      deps,
      { update: async () => {} },
    );
    expect(blocked.status).toBe('refused');
    expect(blocked.message).toContain('@alice');
    deps.inFlight.release('rhea');

    // Global hourly restart limit check
    const tightEnv = parseEnv({
      DISCORD_TOKEN: 'test-token',
      ALLOWED_GUILD_IDS: '123456789012345678',
      ALLOWED_CHANNEL_IDS: '223456789012345678',
      OPERATOR_ROLE_IDS: '323456789012345678',
      OWNER_USER_IDS: '423456789012345678',
      GLOBAL_RESTART_LIMIT_PER_HOUR: '1',
    });
    const depsTight = makeDeps(baseApps, tightEnv);
    depsTight.stateStore.recordGlobalRestart('charon', 'u1');
    const capped = await executeRestartOrStart(
      'restart',
      'rhea',
      undefined,
      undefined,
      { userId: 'u1', userTag: 'dimas', guildId: 'g1', channelId: 'c1' },
      depsTight,
      { update: async () => {} },
    );
    expect(capped.status).toBe('refused');
    expect(capped.message).toContain('Global hourly restart limit');
  });

  it('fails when Docker healthcheck stays starting past healthTimeoutSeconds and skips remaining containers', async () => {
    const fastApps = parseAppsConfig(`
defaults:
  restartCooldownSeconds: 0
  stopTimeoutSeconds: 5
  healthTimeoutSeconds: 5
  atlasTimeoutSeconds: 5
apps:
  - id: rhea
    name: Rhea
    containers: [tools-backend, tools-gateway]
    restartOrder: [tools-backend, tools-gateway]
`);

    const restartedOrder: string[] = [];
    stubHttp(
      (method, path) => {
        if (method === 'POST' && path.includes('/restart')) {
          restartedOrder.push(path.split('/')[2]!);
          return new Response(null, { status: 204 });
        }
        return new Response(
          JSON.stringify({
            Id: 'tools-backend',
            Name: '/tools-backend',
            Image: 'sha256:abc',
            RestartCount: 0,
            State: { Status: 'running', Running: true, Health: { Status: 'starting' } },
          }),
          { status: 200 },
        );
      },
      () => new Response(JSON.stringify({ overall: 'operational', monitors: [] }), { status: 200 }),
    );

    let fakeNow = 2_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);

    const deps = makeDeps(fastApps, baseEnv, async () => {
      fakeNow += 3000;
    });
    const updates: string[] = [];
    const outcome = await executeRestartOrStart(
      'restart',
      'rhea',
      undefined,
      undefined,
      { userId: 'u1', userTag: 'dimas', guildId: 'g1', channelId: 'c1' },
      deps,
      {
        update: async (msg) => {
          updates.push(msg);
        },
      },
    );

    expect(outcome.ok).toBe(false);
    expect(outcome.status).toBe('failed');
    expect(restartedOrder).toEqual(['tools-backend']);
    expect(updates.at(-1)).toContain('Health check timed out');
    expect(updates.at(-1)).toContain('tools-gateway` skipped');
  });
});
