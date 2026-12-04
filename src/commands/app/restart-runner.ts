import { type AtlasClient } from '../../atlas/client.js';
import { type AppsConfig, findAppById } from '../../config/apps.js';
import { type EnvConfig } from '../../config/env.js';
import { evaluateActionCooldown } from '../../core/cooldown.js';
import { formatDurationSeconds } from '../../core/duration.js';
import { type InFlightTracker } from '../../core/ratelimit.js';
import {
  type RestartProgressState,
  buildRestartPlan,
  renderRestartProgress,
} from '../../core/restart-plan.js';
import { type DockerProxyClient, DockerProxyError } from '../../docker/client.js';
import { type AuditLogger } from '../../discord/audit-poster.js';
import { type StateStore } from '../../storage/state.js';

export interface ProgressSink {
  update: (text: string) => Promise<void>;
}

export interface RestartActorInfo {
  userId: string;
  userTag: string;
  guildId: string | null;
  channelId: string | null;
}

export interface AppActionDeps {
  getEnv: () => EnvConfig;
  getAppsConfig: () => AppsConfig;
  docker: DockerProxyClient;
  atlas: AtlasClient;
  stateStore: StateStore;
  auditLogger: AuditLogger;
  inFlight: InFlightTracker;
  sleep?: (ms: number) => Promise<void>;
  healthPollIntervalMs?: number;
  atlasPollIntervalMs?: number;
}

export interface AppActionOutcome {
  ok: boolean;
  status: 'ok' | 'warn' | 'failed' | 'refused';
  message: string;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

async function waitForContainerHealthy(
  docker: DockerProxyClient,
  containerName: string,
  timeoutSeconds: number,
  pollIntervalMs: number,
  sleepFn: (ms: number) => Promise<void>,
): Promise<{ ok: true; elapsedSeconds: number } | { ok: false; error: string }> {
  const startedAt = Date.now();
  const deadline = startedAt + timeoutSeconds * 1000;
  let runningWithoutHealthcheckSince: number | null = null;

  while (Date.now() <= deadline) {
    try {
      const inspect = await docker.inspectContainer(containerName);
      if (inspect.State.Running) {
        const health = inspect.State.Health?.Status;
        if (health === 'healthy') {
          return {
            ok: true,
            elapsedSeconds: Math.max(1, Math.round((Date.now() - startedAt) / 1000)),
          };
        }
        if (!health) {
          if (runningWithoutHealthcheckSince === null) {
            runningWithoutHealthcheckSince = Date.now();
          }
          if (Date.now() - runningWithoutHealthcheckSince >= 5000) {
            return {
              ok: true,
              elapsedSeconds: Math.max(1, Math.round((Date.now() - startedAt) / 1000)),
            };
          }
        }
      } else {
        runningWithoutHealthcheckSince = null;
        if (inspect.State.OOMKilled) {
          return { ok: false, error: 'OOM-killed during startup' };
        }
      }
    } catch (err) {
      if (err instanceof DockerProxyError && err.statusCode === 404) {
        return { ok: false, error: 'Container not found' };
      }
    }

    await sleepFn(pollIntervalMs);
  }

  return { ok: false, error: `Health check timed out after ${timeoutSeconds}s` };
}

export async function executeRestartOrStart(
  mode: 'restart' | 'start',
  appId: string,
  containerOverride: string | undefined,
  reason: string | undefined,
  actor: RestartActorInfo,
  deps: AppActionDeps,
  sink: ProgressSink,
): Promise<AppActionOutcome> {
  const env = deps.getEnv();
  const appsConfig = deps.getAppsConfig();
  const app = findAppById(appsConfig, appId);
  const startMs = Date.now();
  const commandKey = mode === 'restart' ? 'app.restart' : 'app.start';

  if (!app) {
    return { ok: false, status: 'refused', message: `App \`${appId}\` not found.` };
  }

  if (mode === 'restart' && app.protect.includes('restart')) {
    return { ok: false, status: 'refused', message: `**${app.name}** is protected against restarts.` };
  }

  if (containerOverride && !app.containers.includes(containerOverride)) {
    return {
      ok: false,
      status: 'refused',
      message: `Container \`${containerOverride}\` does not belong to **${app.name}**.`,
    };
  }

  const plan = buildRestartPlan(app, appsConfig.defaults, containerOverride);

  // Cooldown & global limit checks
  const cooldownDecision = evaluateActionCooldown({
    lastActionMs: deps.stateStore.getLastActionTime(`${mode}:${app.id}`),
    cooldownSeconds: mode === 'restart' ? plan.timeouts.restartCooldownSeconds : 30,
    recentGlobalRestartsLastHour:
      mode === 'restart' ? deps.stateStore.countGlobalRestartsLastHour() : 0,
    globalRestartLimitPerHour: env.GLOBAL_RESTART_LIMIT_PER_HOUR,
  });

  if (!cooldownDecision.allowed) {
    deps.auditLogger.record({
      userId: actor.userId,
      userTag: actor.userTag,
      guildId: actor.guildId,
      channelId: actor.channelId,
      command: commandKey,
      appId: app.id,
      options: { container: containerOverride },
      result: 'refused',
      durationMs: 0,
      reason: reason ?? null,
      detail: cooldownDecision.reason,
    });
    return { ok: false, status: 'refused', message: cooldownDecision.message };
  }

  // Per-app concurrency lock
  const lock = deps.inFlight.tryAcquire(app.id, mode, actor.userTag);
  if (!lock.ok) {
    return {
      ok: false,
      status: 'refused',
      message: `**${app.name}** is already ${lock.current.action}ing (started by ${lock.current.startedByTag}).`,
    };
  }

  const sleepFn = deps.sleep ?? defaultSleep;
  const healthPollMs = deps.healthPollIntervalMs ?? 2000;
  const atlasPollMs = deps.atlasPollIntervalMs ?? 10_000;

  const auditId = deps.auditLogger.record({
    timestamp: startMs,
    userId: actor.userId,
    userTag: actor.userTag,
    guildId: actor.guildId,
    channelId: actor.channelId,
    command: commandKey,
    appId: app.id,
    options: { container: containerOverride },
    result: 'started',
    durationMs: 0,
    reason: reason ?? null,
  });

  deps.stateStore.recordActionTime(`${mode}:${app.id}`, startMs);
  if (mode === 'restart') {
    deps.stateStore.recordGlobalRestart(app.id, actor.userId, startMs);
  }

  const progress: RestartProgressState = {
    appName: app.name,
    action: mode === 'restart' ? 'Restarting' : 'Starting',
    requestedByTag: actor.userTag,
    containers: plan.containers.map((name) => ({ name, status: { state: 'pending' } })),
    atlasStatus: { state: 'none' },
  };

  try {
    await sink.update(renderRestartProgress(progress));

    // Step 1: Execute Docker restart/start sequentially and wait for Docker health
    for (let i = 0; i < progress.containers.length; i += 1) {
      const entry = progress.containers[i]!;
      entry.status = { state: 'running' };
      await sink.update(renderRestartProgress(progress));

      try {
        if (mode === 'restart') {
          await deps.docker.restartContainer(entry.name, plan.timeouts.stopTimeoutSeconds);
        } else {
          await deps.docker.startContainer(entry.name);
        }
      } catch (err) {
        const msg = err instanceof DockerProxyError ? err.friendlyMessage : 'Docker request failed';
        entry.status = { state: 'failed', error: msg };
        for (let j = i + 1; j < progress.containers.length; j += 1) {
          progress.containers[j]!.status = { state: 'skipped' };
        }
        const elapsed = Math.round((Date.now() - startMs) / 1000);
        progress.finalSummary = `❌ Stopped after \`${entry.name}\` failed (${formatDurationSeconds(elapsed)}).`;
        await sink.update(renderRestartProgress(progress));
        deps.auditLogger.update(auditId, 'failed', Date.now() - startMs, msg);
        await deps.auditLogger.postToChannel(
          `❌ \`${commandKey}\` **${app.name}** by ${actor.userTag} failed at \`${entry.name}\`: ${msg}`,
        );
        return { ok: false, status: 'failed', message: progress.finalSummary };
      }

      const health = await waitForContainerHealthy(
        deps.docker,
        entry.name,
        plan.timeouts.healthTimeoutSeconds,
        healthPollMs,
        sleepFn,
      );

      if (!health.ok) {
        entry.status = { state: 'failed', error: health.error };
        for (let j = i + 1; j < progress.containers.length; j += 1) {
          progress.containers[j]!.status = { state: 'skipped' };
        }
        const elapsed = Math.round((Date.now() - startMs) / 1000);
        progress.finalSummary = `❌ Stopped at \`${entry.name}\`: ${health.error} (${formatDurationSeconds(elapsed)}).`;
        await sink.update(renderRestartProgress(progress));
        deps.auditLogger.update(auditId, 'failed', Date.now() - startMs, health.error);
        await deps.auditLogger.postToChannel(
          `❌ \`${commandKey}\` **${app.name}** by ${actor.userTag} failed at \`${entry.name}\`: ${health.error}`,
        );
        return { ok: false, status: 'failed', message: progress.finalSummary };
      }

      entry.status = { state: 'done', elapsedSeconds: health.elapsedSeconds };
      await sink.update(renderRestartProgress(progress));
    }

    // Step 2: Verify Atlas monitors (or Atlas /api/v1/health for Atlas self-restart)
    let outcomeStatus: 'ok' | 'warn' = 'ok';

    if (plan.isAtlasSelfRestart) {
      progress.atlasStatus = { state: 'waiting' };
      await sink.update(renderRestartProgress(progress));
      const atlasStart = Date.now();
      const atlasDeadline = atlasStart + plan.timeouts.atlasTimeoutSeconds * 1000;
      let atlasHealthy = false;
      while (Date.now() <= atlasDeadline) {
        try {
          const res = await deps.atlas.checkHealth();
          if (res.ok) {
            atlasHealthy = true;
            break;
          }
        } catch {
          // retry until deadline
        }
        await sleepFn(atlasPollMs);
      }
      const atlasElapsed = Math.max(1, Math.round((Date.now() - atlasStart) / 1000));
      if (atlasHealthy) {
        progress.atlasStatus = {
          state: 'up',
          summary: 'Atlas /api/v1/health ok',
          elapsedSeconds: atlasElapsed,
        };
      } else {
        outcomeStatus = 'warn';
        progress.atlasStatus = {
          state: 'timeout',
          summary: 'Atlas /api/v1/health did not become ok in time',
          elapsedSeconds: atlasElapsed,
        };
      }
    } else if (plan.atlasMonitors.length > 0) {
      progress.atlasStatus = { state: 'waiting' };
      await sink.update(renderRestartProgress(progress));
      const atlasStart = Date.now();
      const atlasDeadline = atlasStart + plan.timeouts.atlasTimeoutSeconds * 1000;
      let allUp = false;
      let latestSummary = 'waiting for checks';

      while (Date.now() <= atlasDeadline) {
        try {
          const status = await deps.atlas.getStatus();
          const matched = plan.atlasMonitors.map((id) =>
            status.monitors.find((m) => m.id === id),
          );
          const labels = plan.atlasMonitors.map((id, idx) => {
            const m = matched[idx];
            return `${m?.name ?? id} ${m?.status ?? 'unknown'}`;
          });
          latestSummary = labels.join(' · ');
          if (matched.every((m) => m?.status === 'up')) {
            allUp = true;
            break;
          }
        } catch {
          latestSummary = 'Atlas unreachable';
        }
        await sleepFn(atlasPollMs);
      }

      const atlasElapsed = Math.max(1, Math.round((Date.now() - atlasStart) / 1000));
      if (allUp) {
        progress.atlasStatus = {
          state: 'up',
          summary: latestSummary,
          elapsedSeconds: atlasElapsed,
        };
      } else {
        outcomeStatus = 'warn';
        progress.atlasStatus = {
          state: 'timeout',
          summary: latestSummary,
          elapsedSeconds: atlasElapsed,
        };
      }
    }

    const totalSec = Math.max(1, Math.round((Date.now() - startMs) / 1000));
    progress.finalSummary =
      outcomeStatus === 'ok'
        ? `✅ Done in ${formatDurationSeconds(totalSec)}.`
        : `⚠️ Containers restarted, but Atlas still reports issues (${formatDurationSeconds(totalSec)}).`;

    await sink.update(renderRestartProgress(progress));
    deps.auditLogger.update(auditId, outcomeStatus, Date.now() - startMs, progress.finalSummary);
    const reasonSuffix = reason ? ` (${reason})` : '';
    const emoji = outcomeStatus === 'ok' ? '✅' : '⚠️';
    await deps.auditLogger.postToChannel(
      `${emoji} \`${commandKey}\` **${app.name}** by ${actor.userTag} in ${formatDurationSeconds(totalSec)}${reasonSuffix}`,
    );

    return { ok: outcomeStatus === 'ok', status: outcomeStatus, message: progress.finalSummary };
  } finally {
    deps.inFlight.release(app.id);
  }
}

export async function executeStop(
  appId: string,
  reason: string,
  actor: RestartActorInfo,
  deps: AppActionDeps,
  sink: ProgressSink,
): Promise<AppActionOutcome> {
  const appsConfig = deps.getAppsConfig();
  const app = findAppById(appsConfig, appId);
  const startMs = Date.now();

  if (!app) {
    return { ok: false, status: 'refused', message: `App \`${appId}\` not found.` };
  }
  if (app.protect.includes('stop')) {
    return { ok: false, status: 'refused', message: `**${app.name}** is protected against stopping.` };
  }

  const cooldownDecision = evaluateActionCooldown({
    lastActionMs: deps.stateStore.getLastActionTime(`stop:${app.id}`),
    cooldownSeconds: 30,
    recentGlobalRestartsLastHour: 0,
    globalRestartLimitPerHour: deps.getEnv().GLOBAL_RESTART_LIMIT_PER_HOUR,
  });
  if (!cooldownDecision.allowed) {
    return { ok: false, status: 'refused', message: cooldownDecision.message };
  }

  const lock = deps.inFlight.tryAcquire(app.id, 'stop', actor.userTag);
  if (!lock.ok) {
    return {
      ok: false,
      status: 'refused',
      message: `**${app.name}** is already ${lock.current.action}ing (started by ${lock.current.startedByTag}).`,
    };
  }

  const plan = buildRestartPlan(app, appsConfig.defaults);
  const reverseContainers = [...plan.containers].reverse();
  const auditId = deps.auditLogger.record({
    timestamp: startMs,
    userId: actor.userId,
    userTag: actor.userTag,
    guildId: actor.guildId,
    channelId: actor.channelId,
    command: 'app.stop',
    appId: app.id,
    result: 'started',
    durationMs: 0,
    reason,
  });
  deps.stateStore.recordActionTime(`stop:${app.id}`, startMs);

  const progress: RestartProgressState = {
    appName: app.name,
    action: 'Stopping',
    requestedByTag: actor.userTag,
    containers: reverseContainers.map((name) => ({ name, status: { state: 'pending' } })),
    atlasStatus: { state: 'none' },
  };

  try {
    await sink.update(renderRestartProgress(progress));
    for (let i = 0; i < progress.containers.length; i += 1) {
      const entry = progress.containers[i]!;
      entry.status = { state: 'running' };
      await sink.update(renderRestartProgress(progress));
      const stepStart = Date.now();
      try {
        await deps.docker.stopContainer(entry.name, plan.timeouts.stopTimeoutSeconds);
        entry.status = {
          state: 'done',
          elapsedSeconds: Math.max(1, Math.round((Date.now() - stepStart) / 1000)),
        };
      } catch (err) {
        const msg = err instanceof DockerProxyError ? err.friendlyMessage : 'Stop failed';
        entry.status = { state: 'failed', error: msg };
        progress.finalSummary = `❌ Failed stopping \`${entry.name}\`: ${msg}`;
        await sink.update(renderRestartProgress(progress));
        deps.auditLogger.update(auditId, 'failed', Date.now() - startMs, msg);
        await deps.auditLogger.postToChannel(
          `❌ \`app.stop\` **${app.name}** by ${actor.userTag} failed: ${msg}`,
        );
        return { ok: false, status: 'failed', message: progress.finalSummary };
      }
      await sink.update(renderRestartProgress(progress));
    }

    const totalSec = Math.max(1, Math.round((Date.now() - startMs) / 1000));
    progress.finalSummary = `✅ Stopped **${app.name}** in ${formatDurationSeconds(totalSec)}.`;
    await sink.update(renderRestartProgress(progress));
    deps.auditLogger.update(auditId, 'ok', Date.now() - startMs, reason);
    await deps.auditLogger.postToChannel(
      `🛑 \`app.stop\` **${app.name}** by ${actor.userTag} (${reason})`,
    );
    return { ok: true, status: 'ok', message: progress.finalSummary };
  } finally {
    deps.inFlight.release(app.id);
  }
}
