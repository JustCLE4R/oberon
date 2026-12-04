import { describe, expect, it } from 'vitest';
import { type DockerContainerInspect } from '../../src/docker/types.js';
import { evaluateContainersSignal, evaluateDiskSignal } from '../../src/signals/evaluator.js';

function makeInspect(
  running: boolean,
  health?: string,
  oomKilled: boolean = false,
): DockerContainerInspect {
  return {
    Id: 'abc',
    Name: '/svc',
    Image: 'sha256:1',
    RestartCount: 0,
    State: {
      Status: running ? 'running' : 'exited',
      Running: running,
      OOMKilled: oomKilled,
      ExitCode: running ? 0 : 137,
      Health: health ? { Status: health } : undefined,
    },
  };
}

describe('host signal evaluators', () => {
  it('detects disk threshold breaches', () => {
    expect(
      evaluateDiskSignal(
        [
          {
            mountPath: '/host/mnt/data',
            displayPath: '/mnt/data',
            totalBytes: 100,
            usedBytes: 85,
            freeBytes: 15,
            usedPercent: 85,
          },
        ],
        90,
      ),
    ).toEqual({ status: 'up' });

    expect(
      evaluateDiskSignal(
        [
          {
            mountPath: '/host/mnt/data',
            displayPath: '/mnt/data',
            totalBytes: 100,
            usedBytes: 93,
            freeBytes: 7,
            usedPercent: 93,
          },
        ],
        90,
      ),
    ).toEqual({ status: 'fail', msg: 'disk /mnt/data 93%' });
  });

  it('detects unhealthy, OOM-killed, exited, and restart-loop containers', () => {
    const okMap = new Map<string, DockerContainerInspect | null>([
      ['tools-backend', makeInspect(true, 'healthy')],
    ]);
    expect(
      evaluateContainersSignal({
        managedContainers: ['tools-backend'],
        inspections: okMap,
        recentDieEvents: [],
      }),
    ).toEqual({ status: 'up' });

    const loopRes = evaluateContainersSignal({
      managedContainers: ['tools-backend'],
      inspections: okMap,
      recentDieEvents: [
        { Action: 'die', time: 1, Actor: { Attributes: { name: 'tools-backend', exitCode: '1' } } },
        { Action: 'die', time: 2, Actor: { Attributes: { name: 'tools-backend', exitCode: '1' } } },
        { Action: 'die', time: 3, Actor: { Attributes: { name: 'tools-backend', exitCode: '1' } } },
      ],
    });
    expect(loopRes).toEqual({ status: 'fail', msg: 'tools-backend restarting in a loop' });

    const oomMap = new Map<string, DockerContainerInspect | null>([
      ['tools-backend', makeInspect(false, undefined, true)],
    ]);
    expect(
      evaluateContainersSignal({
        managedContainers: ['tools-backend'],
        inspections: oomMap,
        recentDieEvents: [],
      }),
    ).toEqual({ status: 'fail', msg: 'tools-backend OOM-killed' });
  });
});
