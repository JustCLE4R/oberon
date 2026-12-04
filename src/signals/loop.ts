import { type Logger } from 'pino';
import { pushAtlasHeartbeat } from '../atlas/heartbeat.js';
import { type AppsConfig, getAllManagedContainers } from '../config/apps.js';
import { type EnvConfig } from '../config/env.js';
import { type Redactor } from '../core/redact.js';
import { type DockerProxyClient } from '../docker/client.js';
import { type DockerContainerInspect } from '../docker/types.js';
import { readDiskUsage } from '../host/disk.js';
import { evaluateContainersSignal, evaluateDiskSignal } from './evaluator.js';

export class HostSignalLoop {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly getEnv: () => EnvConfig,
    private readonly getAppsConfig: () => AppsConfig,
    private readonly docker: DockerProxyClient,
    private readonly redactor: Redactor,
    private readonly logger: Logger,
  ) {}

  public start(intervalMs: number = 60_000): void {
    const env = this.getEnv();
    if (!env.HOST_SIGNALS_ENABLED) {
      this.logger.info('Host signal loop disabled via HOST_SIGNALS_ENABLED=false');
      return;
    }
    if (!env.ATLAS_HB_HOST_DISK_TOKEN && !env.ATLAS_HB_HOST_CONTAINERS_TOKEN) {
      this.logger.info('Host signal loop idle: no ATLAS_HB_HOST_* tokens configured');
      return;
    }

    // Run an initial tick after a short delay, then every minute
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    this.timer.unref();
    this.logger.info({ intervalMs }, 'Host signal loop started');
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const env = this.getEnv();
      if (!env.HOST_SIGNALS_ENABLED) return;

      if (env.ATLAS_HB_HOST_DISK_TOKEN) {
        await this.sendDiskHeartbeat(env);
      }

      if (env.ATLAS_HB_HOST_CONTAINERS_TOKEN) {
        await this.sendContainersHeartbeat(env);
      }
    } catch (err) {
      this.logger.warn({ err }, 'Host signal tick failed');
    } finally {
      this.running = false;
    }
  }

  private async sendDiskHeartbeat(env: EnvConfig): Promise<void> {
    if (!env.ATLAS_HB_HOST_DISK_TOKEN) return;
    const disks = await readDiskUsage(env.DISK_WATCH_PATHS);
    if (disks.length === 0) return;

    const evalResult = evaluateDiskSignal(disks, env.DISK_FAIL_PERCENT);
    await pushAtlasHeartbeat(
      env.ATLAS_URL,
      env.ATLAS_HB_HOST_DISK_TOKEN,
      evalResult,
      this.redactor,
    );
  }

  private async sendContainersHeartbeat(env: EnvConfig): Promise<void> {
    if (!env.ATLAS_HB_HOST_CONTAINERS_TOKEN) return;
    const managed = getAllManagedContainers(this.getAppsConfig());
    const inspections = new Map<string, DockerContainerInspect | null>();

    await Promise.all(
      managed.map(async (name) => {
        try {
          const info = await this.docker.inspectContainer(name);
          inspections.set(name, info);
        } catch {
          inspections.set(name, null);
        }
      }),
    );

    const nowSec = Math.floor(Date.now() / 1000);
    const tenMinAgo = nowSec - 600;
    let recentEvents: Awaited<ReturnType<DockerProxyClient['getEvents']>> = [];
    try {
      recentEvents = await this.docker.getEvents(tenMinAgo, nowSec);
    } catch {
      recentEvents = [];
    }

    const evalResult = evaluateContainersSignal({
      managedContainers: managed,
      inspections,
      recentDieEvents: recentEvents,
    });

    await pushAtlasHeartbeat(
      env.ATLAS_URL,
      env.ATLAS_HB_HOST_CONTAINERS_TOKEN,
      evalResult,
      this.redactor,
    );
  }
}
