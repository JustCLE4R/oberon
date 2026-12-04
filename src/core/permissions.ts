export type PermissionLevel = 'viewer' | 'operator' | 'owner';

const LEVEL_RANK: Record<PermissionLevel, number> = {
  viewer: 0,
  operator: 1,
  owner: 2,
};

export interface CommandSpec {
  key: string;
  level: PermissionLevel;
  mutating: boolean;
  bypassLockdown?: boolean;
  description: string;
}

export const COMMAND_PERMISSIONS: Record<string, CommandSpec> = {
  // /atlas
  'atlas.status': {
    key: 'atlas.status',
    level: 'viewer',
    mutating: false,
    description: 'Overall status and monitors grouped like the status page',
  },
  'atlas.monitor': {
    key: 'atlas.monitor',
    level: 'viewer',
    mutating: false,
    description: 'Detailed monitor view with sparkline and recent incidents',
  },
  'atlas.uptime': {
    key: 'atlas.uptime',
    level: 'viewer',
    mutating: false,
    description: 'Uptime table across monitors sorted worst first',
  },
  'atlas.incidents': {
    key: 'atlas.incidents',
    level: 'viewer',
    mutating: false,
    description: 'Paginated recent incidents',
  },

  // /app
  'app.list': {
    key: 'app.list',
    level: 'viewer',
    mutating: false,
    description: 'List all managed apps with container and monitor states',
  },
  'app.info': {
    key: 'app.info',
    level: 'operator',
    mutating: false,
    description: 'Safe container metadata for a managed app',
  },
  'app.logs': {
    key: 'app.logs',
    level: 'operator',
    mutating: false,
    description: 'Fetch and redact recent container logs',
  },
  'app.stats': {
    key: 'app.stats',
    level: 'operator',
    mutating: false,
    description: 'Live CPU, memory, network, and block I/O stats',
  },
  'app.restart': {
    key: 'app.restart',
    level: 'operator',
    mutating: true,
    description: 'Restart an app or single container with confirmation and health checks',
  },
  'app.events': {
    key: 'app.events',
    level: 'operator',
    mutating: false,
    description: 'Recent Docker lifecycle events for an app',
  },
  'app.stop': {
    key: 'app.stop',
    level: 'owner',
    mutating: true,
    description: 'Stop a managed app (requires reason and confirmation)',
  },
  'app.start': {
    key: 'app.start',
    level: 'owner',
    mutating: true,
    description: 'Start stopped containers for a managed app',
  },

  // /host
  'host.overview': {
    key: 'host.overview',
    level: 'operator',
    mutating: false,
    description: 'Host uptime, load, memory, thermal, disk, and Docker counts',
  },
  'host.disk': {
    key: 'host.disk',
    level: 'operator',
    mutating: false,
    description: 'Disk usage for watched host paths',
  },
  'host.top': {
    key: 'host.top',
    level: 'operator',
    mutating: false,
    description: 'Top containers by CPU or memory',
  },
  'host.docker': {
    key: 'host.docker',
    level: 'operator',
    mutating: false,
    description: 'Docker disk usage breakdown and reclaimable space',
  },
  'host.prune': {
    key: 'host.prune',
    level: 'owner',
    mutating: true,
    description: 'Dry-run and prune unused Docker images or build cache',
  },

  // /oberon
  'oberon.help': {
    key: 'oberon.help',
    level: 'viewer',
    mutating: false,
    description: 'List commands available at your permission level',
  },
  'oberon.ping': {
    key: 'oberon.ping',
    level: 'viewer',
    mutating: false,
    description: 'Check gateway, round-trip, Atlas, and Docker proxy latencies',
  },
  'oberon.about': {
    key: 'oberon.about',
    level: 'viewer',
    mutating: false,
    description: 'Bot version, commit, uptime, and project links',
  },
  'oberon.audit': {
    key: 'oberon.audit',
    level: 'operator',
    mutating: false,
    description: 'Query recent entries from the audit log',
  },
  'oberon.permissions': {
    key: 'oberon.permissions',
    level: 'owner',
    mutating: false,
    description: 'Show configured guilds, channels, roles, owners, and command matrix',
  },
  'oberon.lockdown': {
    key: 'oberon.lockdown',
    level: 'owner',
    mutating: true,
    description: 'Activate the kill switch blocking all mutating actions',
  },
  'oberon.unlock': {
    key: 'oberon.unlock',
    level: 'owner',
    mutating: true,
    bypassLockdown: true,
    description: 'Lift an active lockdown after confirmation',
  },
  'oberon.reload': {
    key: 'oberon.reload',
    level: 'owner',
    mutating: true,
    description: 'Reload and validate config/apps.yaml',
  },

  // /report
  'report.now': {
    key: 'report.now',
    level: 'operator',
    mutating: false,
    description: 'Generate and post the server summary report on demand',
  },

  // Phase 3 integrations
  'media.now-playing': {
    key: 'media.now-playing',
    level: 'operator',
    mutating: false,
    description: 'Show active Jellyfin playback sessions',
  },
  'media.latest': {
    key: 'media.latest',
    level: 'viewer',
    mutating: false,
    description: 'Show the 10 latest items added to Jellyfin',
  },
  'media.scan': {
    key: 'media.scan',
    level: 'operator',
    mutating: true,
    description: 'Trigger a Jellyfin library scan',
  },
  'arr.queue': {
    key: 'arr.queue',
    level: 'operator',
    mutating: false,
    description: 'Show Sonarr and Radarr download queues',
  },
  'arr.upcoming': {
    key: 'arr.upcoming',
    level: 'viewer',
    mutating: false,
    description: 'Show Sonarr and Radarr releases due in the next 7 days',
  },
  'arr.health': {
    key: 'arr.health',
    level: 'operator',
    mutating: false,
    description: 'Show health warnings across *arr services',
  },
  'mc.status': {
    key: 'mc.status',
    level: 'viewer',
    mutating: false,
    description: 'Show Minecraft server status, version, MOTD, and online players',
  },
  'tunnel.status': {
    key: 'tunnel.status',
    level: 'operator',
    mutating: false,
    description: 'Show Cloudflare Tunnel connector health and edge locations',
  },
};

export interface PermissionConfig {
  allowedGuildIds: string[];
  allowedChannelIds: string[];
  viewerRoleIds: string[];
  operatorRoleIds: string[];
  ownerUserIds: string[];
  readOnly: boolean;
}

export interface AccessActor {
  userId: string;
  roleIds: string[];
  guildId: string | null;
  channelId: string | null;
}

export interface LockdownInfo {
  locked: boolean;
  reason?: string;
  lockedByTag?: string;
}

export type AccessResult =
  | { allowed: true; level: PermissionLevel }
  | { allowed: false; reason: string; code: 'DM_FORBIDDEN' | 'GUILD_FORBIDDEN' | 'CHANNEL_FORBIDDEN' | 'INSUFFICIENT_LEVEL' | 'READ_ONLY' | 'LOCKED_DOWN' | 'UNKNOWN_COMMAND' };

export function resolveUserLevel(
  userId: string,
  roleIds: string[],
  config: PermissionConfig,
): PermissionLevel | null {
  if (config.ownerUserIds.includes(userId)) {
    return 'owner';
  }
  const roleSet = new Set(roleIds);
  if (config.operatorRoleIds.some((r) => roleSet.has(r))) {
    return 'operator';
  }
  if (config.viewerRoleIds.length === 0 || config.viewerRoleIds.some((r) => roleSet.has(r))) {
    return 'viewer';
  }
  return null;
}

export function levelMeets(actual: PermissionLevel, required: PermissionLevel): boolean {
  return LEVEL_RANK[actual] >= LEVEL_RANK[required];
}

export function checkAccess(
  commandKey: string,
  actor: AccessActor,
  config: PermissionConfig,
  lockdown: LockdownInfo,
): AccessResult {
  const spec = COMMAND_PERMISSIONS[commandKey];
  if (!spec) {
    return { allowed: false, reason: 'Unknown command.', code: 'UNKNOWN_COMMAND' };
  }

  if (!actor.guildId) {
    return {
      allowed: false,
      reason: 'Commands cannot be used in DMs. Please use an allowed server channel.',
      code: 'DM_FORBIDDEN',
    };
  }

  if (!config.allowedGuildIds.includes(actor.guildId)) {
    return {
      allowed: false,
      reason: 'Oberon is not enabled in this server.',
      code: 'GUILD_FORBIDDEN',
    };
  }

  const level = resolveUserLevel(actor.userId, actor.roleIds, config);

  if (level !== 'owner') {
    if (!actor.channelId || !config.allowedChannelIds.includes(actor.channelId)) {
      const primaryChannel = config.allowedChannelIds[0];
      return {
        allowed: false,
        reason: primaryChannel ? `Use <#${primaryChannel}> for Oberon commands.` : 'Use an allowed ops channel.',
        code: 'CHANNEL_FORBIDDEN',
      };
    }
  }

  if (!level || !levelMeets(level, spec.level)) {
    return {
      allowed: false,
      reason: `This command requires **${spec.level}** permission.`,
      code: 'INSUFFICIENT_LEVEL',
    };
  }

  if (spec.mutating) {
    if (config.readOnly && commandKey !== 'oberon.unlock') {
      return {
        allowed: false,
        reason: 'Oberon is running in read-only mode (`READ_ONLY=true`). Mutating actions are disabled.',
        code: 'READ_ONLY',
      };
    }

    if (lockdown.locked && !spec.bypassLockdown) {
      const who = lockdown.lockedByTag ?? 'an owner';
      const why = lockdown.reason ? `: ${lockdown.reason}` : '';
      return {
        allowed: false,
        reason: `Oberon is locked down by ${who}${why}.`,
        code: 'LOCKED_DOWN',
      };
    }
  }

  return { allowed: true, level };
}

export function getCommandsForLevel(level: PermissionLevel): CommandSpec[] {
  return Object.values(COMMAND_PERMISSIONS).filter((spec) => levelMeets(level, spec.level));
}
