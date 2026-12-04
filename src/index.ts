import 'dotenv/config';
import { Events } from 'discord.js';
import { AtlasClient } from './atlas/client.js';
import {
  appCommand,
  handleConfirmAppRestart,
  handleConfirmAppStop,
} from './commands/app/index.js';
import { atlasCommand } from './commands/atlas/index.js';
import { type OberonContext } from './commands/context.js';
import { handleConfirmHostPrune, hostCommand } from './commands/host/index.js';
import { arrCommand } from './commands/integrations/arr.js';
import { mcCommand } from './commands/integrations/mc.js';
import { handleConfirmMediaScan, mediaCommand } from './commands/integrations/media.js';
import { tunnelCommand } from './commands/integrations/tunnel.js';
import { handleConfirmUnlock, oberonCommand } from './commands/oberon/index.js';
import { reportCommand } from './commands/report/index.js';
import { type AppsConfig, loadAppsConfig } from './config/apps.js';
import { collectSecretValues, getEnabledIntegrations, loadEnv } from './config/env.js';
import { InFlightTracker, UserRateLimiter } from './core/ratelimit.js';
import { Redactor } from './core/redact.js';
import { AuditLogger } from './discord/audit-poster.js';
import { attachGuildGuard, createDiscordClient, enforceAllowedGuilds } from './discord/client.js';
import { PaginationStore } from './discord/pagination.js';
import { InteractionRouter } from './discord/router.js';
import { DockerProxyClient } from './docker/client.js';
import { HealthServer, createHealthDependencies } from './health/server.js';
import { ArrClient, type ArrServiceConfig } from './integrations/arr.js';
import { CloudflareTunnelClient } from './integrations/cloudflare.js';
import { JellyfinClient } from './integrations/jellyfin.js';
import { MinecraftClient } from './integrations/minecraft.js';
import { createLogger } from './logger.js';
import { DailyReportScheduler } from './report/scheduler.js';
import { HostSignalLoop } from './signals/loop.js';
import { AuditStore } from './storage/audit.js';
import { OberonDatabase } from './storage/db.js';
import { StateStore } from './storage/state.js';

async function main(): Promise<void> {
  const startedAtMs = Date.now();
  const env = loadEnv();
  const logger = createLogger(env.LOG_LEVEL);

  let appsConfig: AppsConfig;
  try {
    appsConfig = loadAppsConfig(env.APPS_CONFIG_PATH);
  } catch (err) {
    logger.fatal({ err, path: env.APPS_CONFIG_PATH }, 'Failed to load apps configuration');
    process.exit(1);
  }

  const redactor = new Redactor(collectSecretValues(env), env.REDACT_PATTERNS);
  const database = new OberonDatabase(env.DATABASE_PATH);
  const auditStore = new AuditStore(database.db);
  const stateStore = new StateStore(database.db);

  // Prune audit entries older than 400 days on startup and daily thereafter
  auditStore.pruneOld();
  const pruneTimer = setInterval(() => {
    auditStore.pruneOld();
  }, 86_400_000);
  pruneTimer.unref();

  const docker = new DockerProxyClient(env.DOCKER_PROXY_URL, env.DOCKER_TIMEOUT_MS);
  const atlas = new AtlasClient(env.ATLAS_URL, 5000);
  const client = createDiscordClient();
  const enabled = getEnabledIntegrations(env);

  const arrServices: ArrServiceConfig[] = [];
  if (env.SONARR_URL && env.SONARR_API_KEY) {
    arrServices.push({ name: 'Sonarr', url: env.SONARR_URL, apiKey: env.SONARR_API_KEY });
  }
  if (env.RADARR_URL && env.RADARR_API_KEY) {
    arrServices.push({ name: 'Radarr', url: env.RADARR_URL, apiKey: env.RADARR_API_KEY });
  }
  if (env.PROWLARR_URL && env.PROWLARR_API_KEY) {
    arrServices.push({ name: 'Prowlarr', url: env.PROWLARR_URL, apiKey: env.PROWLARR_API_KEY });
  }
  if (env.BAZARR_URL && env.BAZARR_API_KEY) {
    arrServices.push({ name: 'Bazarr', url: env.BAZARR_URL, apiKey: env.BAZARR_API_KEY });
  }

  const auditLogger = new AuditLogger(auditStore, () => env, client, logger);

  const ctx: OberonContext = {
    startedAtMs,
    getEnv: () => env,
    getAppsConfig: () => appsConfig,
    setAppsConfig: (next) => {
      appsConfig = next;
    },
    logger,
    redactor,
    auditStore,
    auditLogger,
    stateStore,
    docker,
    atlas,
    rateLimiter: new UserRateLimiter(5, 10_000),
    inFlight: new InFlightTracker(),
    pagination: new PaginationStore(),
    client,
    integrations: {
      jellyfin:
        enabled.jellyfin && env.JELLYFIN_URL && env.JELLYFIN_API_KEY
          ? new JellyfinClient(env.JELLYFIN_URL, env.JELLYFIN_API_KEY)
          : null,
      arr: enabled.arr && arrServices.length > 0 ? new ArrClient(arrServices) : null,
      minecraft: enabled.minecraft
        ? new MinecraftClient({
            apiUrl: env.MINESTATUS_API_URL,
            host: env.MC_HOST,
            port: env.MC_PORT,
          })
        : null,
      cloudflare:
        enabled.cloudflare && env.CF_ACCOUNT_ID && env.CF_TUNNEL_ID && env.CF_API_TOKEN
          ? new CloudflareTunnelClient(env.CF_ACCOUNT_ID, env.CF_TUNNEL_ID, env.CF_API_TOKEN)
          : null,
    },
  };

  const router = new InteractionRouter(ctx);
  router.registerCommand(atlasCommand);
  router.registerCommand(appCommand);
  router.registerCommand(hostCommand);
  router.registerCommand(oberonCommand);
  router.registerCommand(reportCommand);
  if (ctx.integrations.jellyfin) router.registerCommand(mediaCommand);
  if (ctx.integrations.arr) router.registerCommand(arrCommand);
  if (ctx.integrations.minecraft) router.registerCommand(mcCommand);
  if (ctx.integrations.cloudflare) router.registerCommand(tunnelCommand);

  router.registerConfirmAction('app.restart', handleConfirmAppRestart);
  router.registerConfirmAction('app.stop', handleConfirmAppStop);
  router.registerConfirmAction('host.prune', handleConfirmHostPrune);
  router.registerConfirmAction('oberon.unlock', handleConfirmUnlock);
  router.registerConfirmAction('media.scan', handleConfirmMediaScan);

  attachGuildGuard(client, () => env.ALLOWED_GUILD_IDS, logger);

  client.on(Events.InteractionCreate, (interaction) => {
    void router.handleInteraction(interaction);
  });

  client.once(Events.ClientReady, (readyClient) => {
    logger.info({ user: readyClient.user.tag }, 'Oberon connected to Discord gateway');
    void enforceAllowedGuilds(readyClient, env.ALLOWED_GUILD_IDS, logger);

    // Non-fatal check: warn if any configured atlasMonitors do not exist in Atlas
    void atlas
      .getStatus()
      .then((status) => {
        const known = new Set(status.monitors.map((m) => m.id));
        for (const app of appsConfig.apps) {
          for (const monId of app.atlasMonitors) {
            if (!known.has(monId)) {
              logger.warn({ appId: app.id, monitorId: monId }, 'Configured Atlas monitor ID not found in Atlas');
            }
          }
        }
      })
      .catch((err: unknown) => {
        logger.warn({ err }, 'Could not reach Atlas during startup monitor check');
      });
  });

  const healthServer = new HealthServer(
    env.HEALTH_HOST,
    env.HEALTH_PORT,
    createHealthDependencies(() => client.isReady(), docker, atlas, startedAtMs),
  );
  await healthServer.start();
  if (env.HEALTH_PORT > 0) {
    logger.info({ host: env.HEALTH_HOST, port: env.HEALTH_PORT }, 'Health server listening');
  }

  const hostSignals = new HostSignalLoop(
    () => env,
    () => appsConfig,
    docker,
    redactor,
    logger,
  );
  hostSignals.start();

  const reportScheduler = new DailyReportScheduler(
    () => env,
    client,
    atlas,
    docker,
    auditStore,
    stateStore,
    logger,
  );
  reportScheduler.start();

  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'Shutting down Oberon');
    clearInterval(pruneTimer);
    hostSignals.stop();
    reportScheduler.stop();
    await healthServer.stop();
    await client.destroy();
    database.close();
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  await client.login(env.DISCORD_TOKEN);
}

main().catch((err) => {
  console.error('Fatal startup error:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
