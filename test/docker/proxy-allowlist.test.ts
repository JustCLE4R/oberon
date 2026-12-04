import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadAppsConfig } from '../../src/config/apps.js';
import { buildProxyAllowlist } from '../../src/core/proxy-allowlist.js';

describe('proxy allowlist sync', () => {
  it('matches config/apps.yaml, deploy/socket-proxy.allowlist.json, and deploy/docker-compose.yml', () => {
    const apps = loadAppsConfig('config/apps.yaml');
    const expected = buildProxyAllowlist(apps);

    const saved = JSON.parse(
      fs.readFileSync('deploy/socket-proxy.allowlist.json', 'utf8'),
    ) as typeof expected;
    expect(saved).toEqual(expected);

    const compose = fs.readFileSync('deploy/docker-compose.yml', 'utf8');
    expect(compose).toContain(`- '-allowGET=${expected.allowGET}'`);
    expect(compose).toContain(`- '-allowPOST=${expected.allowPOST}'`);
  });

  it('regex permits managed containers and blocks unlisted containers and dangerous routes', () => {
    const apps = loadAppsConfig('config/apps.yaml');
    const spec = buildProxyAllowlist(apps);
    const getRe = new RegExp(`^${spec.allowGET}$`);
    const postRe = new RegExp(`^${spec.allowPOST}$`);

    // Allowed GETs
    expect(getRe.test('/_ping')).toBe(true);
    expect(getRe.test('/v1.47/containers/json?all=1')).toBe(true);
    expect(getRe.test('/containers/tools-backend/logs?stdout=1&tail=50')).toBe(true);
    expect(getRe.test('/events?since=100&until=200')).toBe(true);
    expect(getRe.test('/system/df')).toBe(true);

    // Allowed POSTs
    expect(postRe.test('/containers/tools-backend/restart?t=10')).toBe(true);
    expect(postRe.test('/containers/rhea-unknown/restart')).toBe(false);
    expect(postRe.test('/containers/unlisted-db/restart')).toBe(false);
    expect(postRe.test('/containers/atlas/stop')).toBe(true); // Oberon config protect:[stop] handles app-level policy; unlisted containers are blocked at proxy
    expect(postRe.test('/containers/create')).toBe(false);
    expect(postRe.test('/containers/tools-backend/exec')).toBe(false);
    expect(postRe.test('/containers/tools-backend/kill')).toBe(false);
    expect(postRe.test('/containers/tools-backend/update')).toBe(false);
    expect(getRe.test('/containers/tools-backend/archive')).toBe(false);
    expect(postRe.test('/images/prune')).toBe(true);
    expect(postRe.test('/volumes/prune')).toBe(false);
  });
});
