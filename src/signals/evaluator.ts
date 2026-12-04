import { type DockerContainerInspect, type DockerEvent } from '../docker/types.js';
import { type DiskUsageEntry } from '../host/disk.js';

export interface DiskSignalEvaluation {
  status: 'up' | 'fail';
  msg?: string;
}

export function evaluateDiskSignal(
  disks: DiskUsageEntry[],
  failPercent: number,
): DiskSignalEvaluation {
  const breaching = disks
    .filter((d) => d.usedPercent >= failPercent)
    .sort((a, b) => b.usedPercent - a.usedPercent);

  if (breaching.length === 0) {
    return { status: 'up' };
  }

  const worst = breaching[0]!;
  const msg =
    breaching.length === 1
      ? `disk ${worst.displayPath} ${Math.round(worst.usedPercent)}%`
      : `disk ${worst.displayPath} ${Math.round(worst.usedPercent)}% (+${breaching.length - 1} more)`;

  return { status: 'fail', msg };
}

export interface ContainerSignalInput {
  managedContainers: string[];
  inspections: Map<string, DockerContainerInspect | null>;
  recentDieEvents: DockerEvent[];
  restartLoopThreshold?: number;
}

export interface ContainerSignalEvaluation {
  status: 'up' | 'fail';
  msg?: string;
}

export function evaluateContainersSignal(
  input: ContainerSignalInput,
): ContainerSignalEvaluation {
  const threshold = input.restartLoopThreshold ?? 3;
  const problems: string[] = [];

  // Count unexpected die/oom events per managed container in the 10-min window
  const dieCounts = new Map<string, number>();
  const oomSeen = new Set<string>();
  const managedSet = new Set(input.managedContainers);

  for (const ev of input.recentDieEvents) {
    const action = (ev.Action || ev.status || '').toLowerCase();
    const name = ev.Actor?.Attributes?.name;
    if (!name || !managedSet.has(name)) continue;

    if (action === 'oom') {
      oomSeen.add(name);
    } else if (action === 'die') {
      const exitCode = Number(ev.Actor?.Attributes?.exitCode ?? '0');
      if (exitCode !== 0) {
        dieCounts.set(name, (dieCounts.get(name) ?? 0) + 1);
      }
    }
  }

  for (const name of input.managedContainers) {
    const inspect = input.inspections.get(name);
    const dieCount = dieCounts.get(name) ?? 0;

    if (dieCount >= threshold) {
      problems.push(`${name} restarting in a loop`);
      continue;
    }

    if (oomSeen.has(name) || inspect?.State.OOMKilled) {
      problems.push(`${name} OOM-killed`);
      continue;
    }

    if (!inspect) {
      problems.push(`${name} missing`);
      continue;
    }

    if (!inspect.State.Running) {
      const exitCode = inspect.State.ExitCode ?? 0;
      problems.push(exitCode !== 0 ? `${name} exited (${exitCode})` : `${name} stopped`);
      continue;
    }

    const health = inspect.State.Health?.Status;
    if (health === 'unhealthy') {
      problems.push(`${name} unhealthy`);
    }
  }

  if (problems.length === 0) {
    return { status: 'up' };
  }

  const msg =
    problems.length === 1
      ? problems[0]!
      : `${problems[0]!} (+${problems.length - 1} more)`;

  return { status: 'fail', msg };
}
