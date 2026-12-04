import { type AppsDefaults, type ManagedApp, resolveAppTimeouts } from '../config/apps.js';
import { formatDurationSeconds } from './duration.js';

export interface RestartPlan {
  appId: string;
  appName: string;
  containers: string[];
  atlasMonitors: string[];
  isAtlasSelfRestart: boolean;
  timeouts: AppsDefaults;
}

export function buildRestartPlan(
  app: ManagedApp,
  defaults: AppsDefaults,
  specificContainer?: string,
): RestartPlan {
  const containers = specificContainer ? [specificContainer] : [...app.restartOrder];
  return {
    appId: app.id,
    appName: app.name,
    containers,
    atlasMonitors: [...app.atlasMonitors],
    isAtlasSelfRestart: app.id === 'atlas',
    timeouts: resolveAppTimeouts(app, defaults),
  };
}

export type ContainerStepStatus =
  | { state: 'pending' }
  | { state: 'running' }
  | { state: 'done'; elapsedSeconds: number }
  | { state: 'failed'; error: string }
  | { state: 'skipped' };

export type AtlasStepStatus =
  | { state: 'none' }
  | { state: 'waiting' }
  | { state: 'up'; summary: string; elapsedSeconds: number }
  | { state: 'timeout'; summary: string; elapsedSeconds: number }
  | { state: 'skipped'; reason: string };

export interface RestartProgressState {
  appName: string;
  action: 'Restarting' | 'Starting' | 'Stopping';
  requestedByTag: string;
  containers: Array<{ name: string; status: ContainerStepStatus }>;
  atlasStatus: AtlasStepStatus;
  finalSummary?: string;
}

export function renderRestartProgress(progress: RestartProgressState): string {
  const lines: string[] = [
    `🔄 **${progress.action} ${progress.appName}…** requested by ${progress.requestedByTag}`,
  ];

  for (const item of progress.containers) {
    const s = item.status;
    if (s.state === 'pending') {
      lines.push(`⬜ \`${item.name}\` · queued`);
    } else if (s.state === 'running') {
      lines.push(`⏳ \`${item.name}\` · working…`);
    } else if (s.state === 'done') {
      const verb = progress.action === 'Stopping' ? 'stopped' : progress.action === 'Starting' ? 'started' : 'restarted';
      const detail = progress.action === 'Stopping' ? '' : ' · healthy';
      lines.push(`✅ \`${item.name}\` ${verb}${detail} after ${formatDurationSeconds(s.elapsedSeconds)}`);
    } else if (s.state === 'failed') {
      lines.push(`❌ \`${item.name}\` failed: ${s.error}`);
    } else {
      lines.push(`⏭️ \`${item.name}\` skipped after previous failure`);
    }
  }

  const a = progress.atlasStatus;
  if (a.state === 'waiting') {
    lines.push('⏳ Waiting for Atlas…');
  } else if (a.state === 'up') {
    lines.push(`✅ Atlas: ${a.summary} (after ${formatDurationSeconds(a.elapsedSeconds)})`);
  } else if (a.state === 'timeout') {
    lines.push(`⚠️ Atlas: ${a.summary} (timed out after ${formatDurationSeconds(a.elapsedSeconds)})`);
  } else if (a.state === 'skipped') {
    lines.push(`ℹ️ Atlas check skipped: ${a.reason}`);
  }

  if (progress.finalSummary) {
    lines.push(progress.finalSummary);
  }

  return lines.join('\n');
}
