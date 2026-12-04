import { describe, expect, it } from 'vitest';
import { type AppsDefaults, type ManagedApp } from '../../src/config/apps.js';
import { buildRestartPlan, renderRestartProgress } from '../../src/core/restart-plan.js';

const defaults: AppsDefaults = {
  restartCooldownSeconds: 120,
  stopTimeoutSeconds: 10,
  healthTimeoutSeconds: 90,
  atlasTimeoutSeconds: 180,
};

describe('restart-plan', () => {
  it('builds plan honoring restartOrder and single container override', () => {
    const rhea: ManagedApp = {
      id: 'rhea',
      name: 'Rhea',
      containers: ['tools-backend', 'tools-gateway'],
      restartOrder: ['tools-backend', 'tools-gateway'],
      defaultLogContainer: 'tools-backend',
      atlasMonitors: ['rhea-api', 'rhea-web'],
      protect: [],
    };
    const full = buildRestartPlan(rhea, defaults);
    expect(full.containers).toEqual(['tools-backend', 'tools-gateway']);
    expect(full.isAtlasSelfRestart).toBe(false);

    const single = buildRestartPlan(rhea, defaults, 'tools-gateway');
    expect(single.containers).toEqual(['tools-gateway']);
  });

  it('renders progressive restart steps cleanly', () => {
    const text = renderRestartProgress({
      appName: 'Rhea',
      action: 'Restarting',
      requestedByTag: '@dimas',
      containers: [
        { name: 'tools-backend', status: { state: 'done', elapsedSeconds: 12 } },
        { name: 'tools-gateway', status: { state: 'running' } },
      ],
      atlasStatus: { state: 'none' },
    });
    expect(text).toContain('Restarting Rhea');
    expect(text).toContain('tools-backend');
    expect(text).toContain('12s');
    expect(text).toContain('tools-gateway');
  });
});
