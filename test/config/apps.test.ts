import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseAppsConfig } from '../../src/config/apps.js';
import { ConfigValidationError } from '../../src/config/env.js';

describe('parseAppsConfig', () => {
  it('loads the repository config/apps.yaml cleanly', () => {
    const raw = fs.readFileSync('config/apps.yaml', 'utf8');
    const cfg = parseAppsConfig(raw);
    expect(cfg.apps.length).toBeGreaterThanOrEqual(5);
    const rhea = cfg.apps.find((a) => a.id === 'rhea');
    expect(rhea?.restartOrder).toEqual(['tools-backend', 'tools-worker', 'tools-gateway']);
    expect(rhea?.defaultLogContainer).toBe('tools-backend');
  });

  it('rejects oberon, oberon-docker-proxy, and tools-migrate containers and app ids', () => {
    for (const forbidden of ['oberon', 'oberon-docker-proxy', 'tools-migrate']) {
      expect(() =>
        parseAppsConfig(`
apps:
  - id: bad
    name: Bad
    containers: [${forbidden}]
`),
      ).toThrow(ConfigValidationError);

      expect(() =>
        parseAppsConfig(`
apps:
  - id: ${forbidden}
    name: Bad
    containers: [some-container]
`),
      ).toThrow(ConfigValidationError);
    }
  });

  it('rejects restartOrder or defaultLogContainer not listed in containers', () => {
    expect(() =>
      parseAppsConfig(`
apps:
  - id: rhea
    name: Rhea
    containers: [a]
    restartOrder: [a, b]
`),
    ).toThrow(/restartOrder/);

    expect(() =>
      parseAppsConfig(`
apps:
  - id: rhea
    name: Rhea
    containers: [a]
    defaultLogContainer: b
`),
    ).toThrow(/defaultLogContainer/);
  });

  it('rejects duplicate app ids and a container shared across two apps', () => {
    expect(() =>
      parseAppsConfig(`
apps:
  - id: app1
    name: One
    containers: [c1]
  - id: app1
    name: Two
    containers: [c2]
`),
    ).toThrow(/Duplicate app id/);

    expect(() =>
      parseAppsConfig(`
apps:
  - id: app1
    name: One
    containers: [shared]
  - id: app2
    name: Two
    containers: [shared]
`),
    ).toThrow(/belongs to both/);
  });
});
