import { z } from 'zod';

export class ConfigValidationError extends Error {
  public readonly issues: Array<{ field: string; message: string }>;

  constructor(message: string, issues: Array<{ field: string; message: string }>) {
    super(message);
    this.name = 'ConfigValidationError';
    this.issues = issues;
  }
}

function splitCsv(val: string | undefined): string[] {
  if (!val) return [];
  return val
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function parseBool(val: string | undefined, defaultVal: boolean): boolean {
  if (val === undefined || val.trim() === '') return defaultVal;
  const normalized = val.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true;
  if (normalized === 'false' || normalized === '0' || normalized === 'no') return false;
  throw new Error(`Expected boolean (true/false), got invalid value`);
}

function isValidTimeZone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const snowflakeSchema = z.string().regex(/^\d{15,22}$/, 'Must be a valid Discord snowflake ID');

const envInputSchema = z.object({
  DISCORD_TOKEN: z.string().trim().min(1, 'DISCORD_TOKEN is required'),
  DISCORD_CLIENT_ID: z.string().trim().optional().default(''),
  ALLOWED_GUILD_IDS: z.string().trim().min(1, 'ALLOWED_GUILD_IDS is required'),
  ALLOWED_CHANNEL_IDS: z.string().trim().min(1, 'ALLOWED_CHANNEL_IDS is required'),
  VIEWER_ROLE_IDS: z.string().optional().default(''),
  OPERATOR_ROLE_IDS: z.string().optional().default(''),
  OWNER_USER_IDS: z.string().trim().min(1, 'OWNER_USER_IDS is required'),
  AUDIT_CHANNEL_ID: z.string().trim().optional().default(''),
  LOG_READS_TO_CHANNEL: z.string().optional(),
  READ_ONLY: z.string().optional(),
  CONFIRM_TIMEOUT_SECONDS: z.coerce.number().int().min(10).max(600).default(60),
  GLOBAL_RESTART_LIMIT_PER_HOUR: z.coerce.number().int().min(1).max(1000).default(10),
  DOCKER_PROXY_URL: z.string().trim().url().default('http://oberon-docker-proxy:2375'),
  DOCKER_TIMEOUT_MS: z.coerce.number().int().min(500).max(60000).default(5000),
  ATLAS_URL: z.string().trim().url().default('http://atlas:3000'),
  ATLAS_PUBLIC_URL: z.string().trim().url().default('https://status.yudistira.dev'),
  HOST_SIGNALS_ENABLED: z.string().optional(),
  ATLAS_HB_HOST_DISK_TOKEN: z.string().trim().optional().default(''),
  ATLAS_HB_HOST_CONTAINERS_TOKEN: z.string().trim().optional().default(''),
  DISK_WATCH_PATHS: z.string().optional().default('/host/root,/host/mnt/data'),
  DISK_WARN_PERCENT: z.coerce.number().min(1).max(99).default(80),
  DISK_FAIL_PERCENT: z.coerce.number().min(2).max(100).default(90),
  REPORT_ENABLED: z.string().optional(),
  REPORT_CHANNEL_ID: z.string().trim().optional().default(''),
  REPORT_TIME: z
    .string()
    .trim()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'REPORT_TIME must be HH:MM (00:00–23:59)')
    .default('08:00'),
  REPORT_TIMEZONE: z
    .string()
    .trim()
    .refine(isValidTimeZone, 'REPORT_TIMEZONE must be a valid IANA timezone')
    .default('Asia/Jakarta'),
  REDACT_PATTERNS: z.string().optional().default(''),
  APPS_CONFIG_PATH: z.string().trim().min(1).default('config/apps.yaml'),
  DATABASE_PATH: z.string().trim().min(1).default('/app/data/oberon.db'),
  HEALTH_PORT: z.coerce.number().int().min(0).max(65535).default(8080),
  HEALTH_HOST: z.string().trim().min(1).default('0.0.0.0'),
  LOG_LEVEL: z
    .enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent'])
    .default('info'),
  GIT_COMMIT: z.string().trim().optional().default(''),

  // Phase 3 integrations
  JELLYFIN_URL: z.string().trim().optional().default(''),
  JELLYFIN_API_KEY: z.string().trim().optional().default(''),

  SONARR_URL: z.string().trim().optional().default(''),
  SONARR_API_KEY: z.string().trim().optional().default(''),
  RADARR_URL: z.string().trim().optional().default(''),
  RADARR_API_KEY: z.string().trim().optional().default(''),
  PROWLARR_URL: z.string().trim().optional().default(''),
  PROWLARR_API_KEY: z.string().trim().optional().default(''),
  BAZARR_URL: z.string().trim().optional().default(''),
  BAZARR_API_KEY: z.string().trim().optional().default(''),

  MINESTATUS_API_URL: z.string().trim().optional().default(''),
  MC_HOST: z.string().trim().optional().default(''),
  MC_PORT: z.coerce.number().int().min(1).max(65535).default(25565),

  CF_ACCOUNT_ID: z.string().trim().optional().default(''),
  CF_TUNNEL_ID: z.string().trim().optional().default(''),
  CF_API_TOKEN: z.string().trim().optional().default(''),
});

export interface EnvConfig {
  DISCORD_TOKEN: string;
  DISCORD_CLIENT_ID: string;
  ALLOWED_GUILD_IDS: string[];
  ALLOWED_CHANNEL_IDS: string[];
  VIEWER_ROLE_IDS: string[];
  OPERATOR_ROLE_IDS: string[];
  OWNER_USER_IDS: string[];
  AUDIT_CHANNEL_ID: string | null;
  LOG_READS_TO_CHANNEL: boolean;
  READ_ONLY: boolean;
  CONFIRM_TIMEOUT_SECONDS: number;
  GLOBAL_RESTART_LIMIT_PER_HOUR: number;
  DOCKER_PROXY_URL: string;
  DOCKER_TIMEOUT_MS: number;
  ATLAS_URL: string;
  ATLAS_PUBLIC_URL: string;
  HOST_SIGNALS_ENABLED: boolean;
  ATLAS_HB_HOST_DISK_TOKEN: string | null;
  ATLAS_HB_HOST_CONTAINERS_TOKEN: string | null;
  DISK_WATCH_PATHS: string[];
  DISK_WARN_PERCENT: number;
  DISK_FAIL_PERCENT: number;
  REPORT_ENABLED: boolean;
  REPORT_CHANNEL_ID: string | null;
  REPORT_TIME: string;
  REPORT_TIMEZONE: string;
  REDACT_PATTERNS: RegExp[];
  APPS_CONFIG_PATH: string;
  DATABASE_PATH: string;
  HEALTH_PORT: number;
  HEALTH_HOST: string;
  LOG_LEVEL: 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal' | 'silent';
  GIT_COMMIT: string | null;

  JELLYFIN_URL: string | null;
  JELLYFIN_API_KEY: string | null;

  SONARR_URL: string | null;
  SONARR_API_KEY: string | null;
  RADARR_URL: string | null;
  RADARR_API_KEY: string | null;
  PROWLARR_URL: string | null;
  PROWLARR_API_KEY: string | null;
  BAZARR_URL: string | null;
  BAZARR_API_KEY: string | null;

  MINESTATUS_API_URL: string | null;
  MC_HOST: string | null;
  MC_PORT: number;

  CF_ACCOUNT_ID: string | null;
  CF_TUNNEL_ID: string | null;
  CF_API_TOKEN: string | null;
}

export interface EnabledIntegrations {
  jellyfin: boolean;
  arr: boolean;
  minecraft: boolean;
  cloudflare: boolean;
}

export function parseEnv(raw: Record<string, string | undefined>): EnvConfig {
  const issues: Array<{ field: string; message: string }> = [];

  const parsed = envInputSchema.safeParse(raw);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      issues.push({
        field: issue.path.join('.') || 'env',
        message: issue.message,
      });
    }
    throw new ConfigValidationError(
      `Invalid environment configuration: ${issues.map((i) => `${i.field} (${i.message})`).join('; ')}`,
      issues,
    );
  }

  const data = parsed.data;

  const parseSnowflakeList = (field: string, value: string, required: boolean): string[] => {
    const items = splitCsv(value);
    if (required && items.length === 0) {
      issues.push({ field, message: `${field} must contain at least one Discord ID` });
      return [];
    }
    for (const item of items) {
      const check = snowflakeSchema.safeParse(item);
      if (!check.success) {
        issues.push({ field, message: `Invalid Discord ID in ${field}` });
      }
    }
    return items;
  };

  const ALLOWED_GUILD_IDS = parseSnowflakeList('ALLOWED_GUILD_IDS', data.ALLOWED_GUILD_IDS, true);
  const ALLOWED_CHANNEL_IDS = parseSnowflakeList('ALLOWED_CHANNEL_IDS', data.ALLOWED_CHANNEL_IDS, true);
  const VIEWER_ROLE_IDS = parseSnowflakeList('VIEWER_ROLE_IDS', data.VIEWER_ROLE_IDS, false);
  const OPERATOR_ROLE_IDS = parseSnowflakeList('OPERATOR_ROLE_IDS', data.OPERATOR_ROLE_IDS, false);
  // Empty = owners only. A guild ID here is the @everyone role and would make every member an Operator.
  if (OPERATOR_ROLE_IDS.some((id) => ALLOWED_GUILD_IDS.includes(id))) {
    issues.push({
      field: 'OPERATOR_ROLE_IDS',
      message: 'OPERATOR_ROLE_IDS must not contain a guild ID (that is the @everyone role)',
    });
  }
  const OWNER_USER_IDS = parseSnowflakeList('OWNER_USER_IDS', data.OWNER_USER_IDS, true);

  if (data.DISCORD_CLIENT_ID) {
    const check = snowflakeSchema.safeParse(data.DISCORD_CLIENT_ID);
    if (!check.success) {
      issues.push({ field: 'DISCORD_CLIENT_ID', message: 'Must be a valid Discord snowflake ID' });
    }
  }

  if (data.AUDIT_CHANNEL_ID) {
    const check = snowflakeSchema.safeParse(data.AUDIT_CHANNEL_ID);
    if (!check.success) {
      issues.push({ field: 'AUDIT_CHANNEL_ID', message: 'Must be a valid Discord snowflake ID' });
    }
  }

  if (data.REPORT_CHANNEL_ID) {
    const check = snowflakeSchema.safeParse(data.REPORT_CHANNEL_ID);
    if (!check.success) {
      issues.push({ field: 'REPORT_CHANNEL_ID', message: 'Must be a valid Discord snowflake ID' });
    }
  }

  const safeBool = (field: string, val: string | undefined, def: boolean): boolean => {
    try {
      return parseBool(val, def);
    } catch (err) {
      issues.push({ field, message: err instanceof Error ? err.message : 'Invalid boolean' });
      return def;
    }
  };

  const LOG_READS_TO_CHANNEL = safeBool('LOG_READS_TO_CHANNEL', data.LOG_READS_TO_CHANNEL, false);
  const READ_ONLY = safeBool('READ_ONLY', data.READ_ONLY, false);
  const HOST_SIGNALS_ENABLED = safeBool('HOST_SIGNALS_ENABLED', data.HOST_SIGNALS_ENABLED, true);
  const REPORT_ENABLED = safeBool('REPORT_ENABLED', data.REPORT_ENABLED, false);

  if (data.DISK_FAIL_PERCENT <= data.DISK_WARN_PERCENT) {
    issues.push({
      field: 'DISK_FAIL_PERCENT',
      message: 'DISK_FAIL_PERCENT must be strictly greater than DISK_WARN_PERCENT',
    });
  }

  if (REPORT_ENABLED && !data.REPORT_CHANNEL_ID) {
    issues.push({
      field: 'REPORT_CHANNEL_ID',
      message: 'REPORT_CHANNEL_ID is required when REPORT_ENABLED=true',
    });
  }

  const DISK_WATCH_PATHS = splitCsv(data.DISK_WATCH_PATHS);
  if (DISK_WATCH_PATHS.length === 0) {
    issues.push({ field: 'DISK_WATCH_PATHS', message: 'At least one disk watch path is required' });
  }

  const REDACT_PATTERNS: RegExp[] = [];
  for (const patternStr of splitCsv(data.REDACT_PATTERNS)) {
    try {
      REDACT_PATTERNS.push(new RegExp(patternStr, 'g'));
    } catch {
      issues.push({
        field: 'REDACT_PATTERNS',
        message: 'Contains an invalid regular expression',
      });
    }
  }

  const validateUrlField = (field: string, value: string): string | null => {
    if (!value) return null;
    try {
      const u = new URL(value);
      return u.toString().replace(/\/+$/, '');
    } catch {
      issues.push({ field, message: `${field} must be a valid URL` });
      return null;
    }
  };

  const JELLYFIN_URL = validateUrlField('JELLYFIN_URL', data.JELLYFIN_URL);
  const SONARR_URL = validateUrlField('SONARR_URL', data.SONARR_URL);
  const RADARR_URL = validateUrlField('RADARR_URL', data.RADARR_URL);
  const PROWLARR_URL = validateUrlField('PROWLARR_URL', data.PROWLARR_URL);
  const BAZARR_URL = validateUrlField('BAZARR_URL', data.BAZARR_URL);
  const MINESTATUS_API_URL = validateUrlField('MINESTATUS_API_URL', data.MINESTATUS_API_URL);

  if (issues.length > 0) {
    throw new ConfigValidationError(
      `Invalid environment configuration: ${issues.map((i) => `${i.field} (${i.message})`).join('; ')}`,
      issues,
    );
  }

  return {
    DISCORD_TOKEN: data.DISCORD_TOKEN,
    DISCORD_CLIENT_ID: data.DISCORD_CLIENT_ID,
    ALLOWED_GUILD_IDS,
    ALLOWED_CHANNEL_IDS,
    VIEWER_ROLE_IDS,
    OPERATOR_ROLE_IDS,
    OWNER_USER_IDS,
    AUDIT_CHANNEL_ID: data.AUDIT_CHANNEL_ID || null,
    LOG_READS_TO_CHANNEL,
    READ_ONLY,
    CONFIRM_TIMEOUT_SECONDS: data.CONFIRM_TIMEOUT_SECONDS,
    GLOBAL_RESTART_LIMIT_PER_HOUR: data.GLOBAL_RESTART_LIMIT_PER_HOUR,
    DOCKER_PROXY_URL: data.DOCKER_PROXY_URL.replace(/\/+$/, ''),
    DOCKER_TIMEOUT_MS: data.DOCKER_TIMEOUT_MS,
    ATLAS_URL: data.ATLAS_URL.replace(/\/+$/, ''),
    ATLAS_PUBLIC_URL: data.ATLAS_PUBLIC_URL.replace(/\/+$/, ''),
    HOST_SIGNALS_ENABLED,
    ATLAS_HB_HOST_DISK_TOKEN: data.ATLAS_HB_HOST_DISK_TOKEN || null,
    ATLAS_HB_HOST_CONTAINERS_TOKEN: data.ATLAS_HB_HOST_CONTAINERS_TOKEN || null,
    DISK_WATCH_PATHS,
    DISK_WARN_PERCENT: data.DISK_WARN_PERCENT,
    DISK_FAIL_PERCENT: data.DISK_FAIL_PERCENT,
    REPORT_ENABLED,
    REPORT_CHANNEL_ID: data.REPORT_CHANNEL_ID || null,
    REPORT_TIME: data.REPORT_TIME,
    REPORT_TIMEZONE: data.REPORT_TIMEZONE,
    REDACT_PATTERNS,
    APPS_CONFIG_PATH: data.APPS_CONFIG_PATH,
    DATABASE_PATH: data.DATABASE_PATH,
    HEALTH_PORT: data.HEALTH_PORT,
    HEALTH_HOST: data.HEALTH_HOST,
    LOG_LEVEL: data.LOG_LEVEL,
    GIT_COMMIT: data.GIT_COMMIT || null,

    JELLYFIN_URL,
    JELLYFIN_API_KEY: data.JELLYFIN_API_KEY || null,

    SONARR_URL,
    SONARR_API_KEY: data.SONARR_API_KEY || null,
    RADARR_URL,
    RADARR_API_KEY: data.RADARR_API_KEY || null,
    PROWLARR_URL,
    PROWLARR_API_KEY: data.PROWLARR_API_KEY || null,
    BAZARR_URL,
    BAZARR_API_KEY: data.BAZARR_API_KEY || null,

    MINESTATUS_API_URL,
    MC_HOST: data.MC_HOST || null,
    MC_PORT: data.MC_PORT,

    CF_ACCOUNT_ID: data.CF_ACCOUNT_ID || null,
    CF_TUNNEL_ID: data.CF_TUNNEL_ID || null,
    CF_API_TOKEN: data.CF_API_TOKEN || null,
  };
}

export function loadEnv(): EnvConfig {
  try {
    return parseEnv(process.env);
  } catch (err) {
    if (err instanceof ConfigValidationError) {
      console.error(`Configuration error: ${err.message}`);
    } else {
      console.error('Configuration error: Failed to parse environment variables');
    }
    process.exit(1);
  }
}

export function collectSecretValues(env: EnvConfig): string[] {
  const candidates = [
    env.DISCORD_TOKEN,
    env.ATLAS_HB_HOST_DISK_TOKEN,
    env.ATLAS_HB_HOST_CONTAINERS_TOKEN,
    env.JELLYFIN_API_KEY,
    env.SONARR_API_KEY,
    env.RADARR_API_KEY,
    env.PROWLARR_API_KEY,
    env.BAZARR_API_KEY,
    env.CF_API_TOKEN,
  ];
  return candidates.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
}

export function getEnabledIntegrations(env: EnvConfig): EnabledIntegrations {
  const jellyfin = Boolean(env.JELLYFIN_URL && env.JELLYFIN_API_KEY);
  const arr = Boolean(
    (env.SONARR_URL && env.SONARR_API_KEY) ||
      (env.RADARR_URL && env.RADARR_API_KEY) ||
      (env.PROWLARR_URL && env.PROWLARR_API_KEY) ||
      (env.BAZARR_URL && env.BAZARR_API_KEY),
  );
  const minecraft = Boolean(env.MINESTATUS_API_URL || env.MC_HOST);
  const cloudflare = Boolean(env.CF_ACCOUNT_ID && env.CF_TUNNEL_ID && env.CF_API_TOKEN);

  return { jellyfin, arr, minecraft, cloudflare };
}
