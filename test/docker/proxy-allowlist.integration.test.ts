import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadAppsConfig } from '../../src/config/apps.js';
import { buildProxyAllowlist } from '../../src/core/proxy-allowlist.js';

function isDockerDaemonAvailable(): boolean {
  const res = spawnSync('docker', ['info'], { stdio: 'ignore', timeout: 5000 });
  return res.status === 0;
}

const requireDocker = process.env.REQUIRE_DOCKER === 'true';
const dockerReady = isDockerDaemonAvailable();
const runSuite = requireDocker || dockerReady;

describe.skipIf(!runSuite)('wollomatic/socket-proxy real container allowlist integration', () => {
  const networkName = `oberon-proxy-test-${Date.now()}`;
  const mockName = `oberon-mock-docker-${Date.now()}`;
  const proxyName = `oberon-real-proxy-${Date.now()}`;
  let tempDir = '';

  afterAll(() => {
    for (const c of [proxyName, mockName]) {
      try {
        execFileSync('docker', ['rm', '-f', c], { stdio: 'ignore' });
      } catch {
        // ignore
      }
    }
    try {
      execFileSync('docker', ['network', 'rm', networkName], { stdio: 'ignore' });
    } catch {
      // ignore
    }
    if (tempDir) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('allows configured routes and returns 403 for create, exec, archive, kill, DELETE, update, and unlisted containers', async () => {
    if (requireDocker && !dockerReady) {
      throw new Error('REQUIRE_DOCKER=true but Docker daemon is unavailable');
    }

    const apps = loadAppsConfig('config/apps.yaml');
    const allowlist = buildProxyAllowlist(apps);

    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oberon-proxy-'));
    const sockDir = path.join(tempDir, 'sock');
    fs.mkdirSync(sockDir, { recursive: true });

    const mockServerScript = `
      const http = require('node:http');
      const fs = require('node:fs');
      const sock = '/sock/docker.sock';
      try { fs.unlinkSync(sock); } catch {}
      const srv = http.createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, method: req.method, url: req.url }));
      });
      srv.listen(sock, () => { fs.chmodSync(sock, 0o666); });
    `;

    execFileSync('docker', ['network', 'create', networkName]);
    execFileSync('docker', [
      'run',
      '-d',
      '--name',
      mockName,
      '--network',
      networkName,
      '-v',
      `${sockDir}:/sock`,
      'node:24-slim',
      'node',
      '-e',
      mockServerScript,
    ]);

    // Wait briefly for mock unix socket
    await new Promise((r) => setTimeout(r, 1500));

    execFileSync('docker', [
      'run',
      '-d',
      '--name',
      proxyName,
      '--network',
      networkName,
      '-p',
      '127.0.0.1:0:2375',
      '-v',
      `${sockDir}/docker.sock:/var/run/docker.sock:ro`,
      'wollomatic/socket-proxy:1',
      '-loglevel=debug',
      '-listenip=0.0.0.0',
      '-allowfrom=0.0.0.0/0',
      `-allowGET=${allowlist.allowGET}`,
      `-allowPOST=${allowlist.allowPOST}`,
    ]);

    await new Promise((r) => setTimeout(r, 1500));
    const portMapping = execFileSync('docker', ['port', proxyName, '2375/tcp'], {
      encoding: 'utf8',
    }).trim();
    const port = portMapping.split(':').pop()!;
    const baseUrl = `http://127.0.0.1:${port}`;

    // Allowed routes
    const pingRes = await fetch(`${baseUrl}/_ping`);
    expect(pingRes.status).toBe(200);

    const listRes = await fetch(`${baseUrl}/containers/json?all=1`);
    expect(listRes.status).toBe(200);

    const restartAllowed = await fetch(`${baseUrl}/containers/tools-backend/restart?t=5`, {
      method: 'POST',
    });
    expect(restartAllowed.status).toBe(200);

    // Denied routes (must all return 403)
    const deniedCases: Array<{ method: string; path: string }> = [
      { method: 'POST', path: '/containers/create' },
      { method: 'POST', path: '/containers/tools-backend/exec' },
      { method: 'GET', path: '/containers/tools-backend/archive?path=/etc' },
      { method: 'POST', path: '/containers/tools-backend/kill' },
      { method: 'DELETE', path: '/containers/tools-backend' },
      { method: 'POST', path: '/containers/tools-backend/update' },
      { method: 'POST', path: '/containers/unlisted-container/restart' },
    ];

    for (const testCase of deniedCases) {
      const res = await fetch(`${baseUrl}${testCase.path}`, { method: testCase.method });
      expect(res.status, `${testCase.method} ${testCase.path} should be 403`).toBe(403);
    }
  }, 60_000);
});
