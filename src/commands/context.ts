import { type Client } from 'discord.js';
import { type Logger } from 'pino';
import { type AtlasClient } from '../atlas/client.js';
import { type AppsConfig } from '../config/apps.js';
import { type EnvConfig } from '../config/env.js';
import { type InFlightTracker, type UserRateLimiter } from '../core/ratelimit.js';
import { type Redactor } from '../core/redact.js';
import { type DockerProxyClient } from '../docker/client.js';
import { type AuditLogger } from '../discord/audit-poster.js';
import { type PaginationStore } from '../discord/pagination.js';
import { type ArrClient } from '../integrations/arr.js';
import { type CloudflareTunnelClient } from '../integrations/cloudflare.js';
import { type JellyfinClient } from '../integrations/jellyfin.js';
import { type MinecraftClient } from '../integrations/minecraft.js';
import { type AuditStore } from '../storage/audit.js';
import { type StateStore } from '../storage/state.js';

export interface OberonContext {
  startedAtMs: number;
  getEnv: () => EnvConfig;
  getAppsConfig: () => AppsConfig;
  setAppsConfig: (next: AppsConfig) => void;
  logger: Logger;
  redactor: Redactor;
  auditStore: AuditStore;
  auditLogger: AuditLogger;
  stateStore: StateStore;
  docker: DockerProxyClient;
  atlas: AtlasClient;
  rateLimiter: UserRateLimiter;
  inFlight: InFlightTracker;
  pagination: PaginationStore;
  client: Client;
  integrations: {
    jellyfin: JellyfinClient | null;
    arr: ArrClient | null;
    minecraft: MinecraftClient | null;
    cloudflare: CloudflareTunnelClient | null;
  };
}
