import fs from 'node:fs';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { ConfigValidationError } from './env.js';

export const FORBIDDEN_CONTAINER_NAMES = new Set([
  'oberon',
  'oberon-docker-proxy',
  'tools-migrate',
]);

export const FORBIDDEN_APP_IDS = new Set(['oberon', 'oberon-docker-proxy', 'tools-migrate']);

const slugRegex = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const containerNameRegex = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;

const defaultsSchema = z
  .object({
    restartCooldownSeconds: z.number().int().min(0).max(86400).default(120),
    stopTimeoutSeconds: z.number().int().min(1).max(300).default(10),
    healthTimeoutSeconds: z.number().int().min(5).max(600).default(90),
    atlasTimeoutSeconds: z.number().int().min(5).max(600).default(180),
  })
  .default({});

const protectFlagSchema = z.enum(['restart', 'stop']);

const rawAppSchema = z.object({
  id: z.string().trim().regex(slugRegex, 'App id must be a lowercase slug (a-z, 0-9, hyphens)'),
  name: z.string().trim().min(1, 'App name is required').max(64),
  containers: z
    .array(z.string().trim().regex(containerNameRegex, 'Invalid Docker container name'))
    .min(1, 'App must list at least one container'),
  restartOrder: z
    .array(z.string().trim().regex(containerNameRegex, 'Invalid Docker container name'))
    .optional(),
  defaultLogContainer: z
    .string()
    .trim()
    .regex(containerNameRegex, 'Invalid Docker container name')
    .optional(),
  atlasMonitors: z.array(z.string().trim().min(1)).optional().default([]),
  protect: z.array(protectFlagSchema).optional().default([]),
  restartCooldownSeconds: z.number().int().min(0).max(86400).optional(),
  stopTimeoutSeconds: z.number().int().min(1).max(300).optional(),
  healthTimeoutSeconds: z.number().int().min(5).max(600).optional(),
  atlasTimeoutSeconds: z.number().int().min(5).max(600).optional(),
});

const rawAppsFileSchema = z.object({
  defaults: defaultsSchema,
  apps: z.array(rawAppSchema).min(1, 'apps.yaml must define at least one app'),
});

export type ProtectFlag = z.infer<typeof protectFlagSchema>;
export type AppsDefaults = z.infer<typeof defaultsSchema>;

export interface ManagedApp {
  id: string;
  name: string;
  containers: string[];
  restartOrder: string[];
  defaultLogContainer: string;
  atlasMonitors: string[];
  protect: ProtectFlag[];
  restartCooldownSeconds?: number;
  stopTimeoutSeconds?: number;
  healthTimeoutSeconds?: number;
  atlasTimeoutSeconds?: number;
}

export interface AppsConfig {
  defaults: AppsDefaults;
  apps: ManagedApp[];
}

export function parseAppsConfig(yamlText: string): AppsConfig {
  let rawObj: unknown;
  try {
    rawObj = parseYaml(yamlText);
  } catch (err) {
    throw new ConfigValidationError(
      `Invalid YAML syntax in apps.yaml: ${err instanceof Error ? err.message : 'parse error'}`,
      [{ field: 'apps.yaml', message: 'Invalid YAML syntax' }],
    );
  }

  const parsed = rawAppsFileSchema.safeParse(rawObj);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => ({
      field: issue.path.join('.') || 'apps.yaml',
      message: issue.message,
    }));
    throw new ConfigValidationError(
      `Invalid apps.yaml: ${issues.map((i) => `${i.field} (${i.message})`).join('; ')}`,
      issues,
    );
  }

  const issues: Array<{ field: string; message: string }> = [];
  const seenAppIds = new Set<string>();
  const containerOwner = new Map<string, string>();
  const normalizedApps: ManagedApp[] = [];

  for (const app of parsed.data.apps) {
    if (FORBIDDEN_APP_IDS.has(app.id)) {
      issues.push({
        field: `apps.${app.id}.id`,
        message: `App id '${app.id}' is forbidden`,
      });
    }

    if (seenAppIds.has(app.id)) {
      issues.push({
        field: `apps.${app.id}.id`,
        message: `Duplicate app id '${app.id}'`,
      });
    }
    seenAppIds.add(app.id);

    const containerSet = new Set<string>();
    for (const container of app.containers) {
      if (FORBIDDEN_CONTAINER_NAMES.has(container)) {
        issues.push({
          field: `apps.${app.id}.containers`,
          message: `Container '${container}' cannot be managed by Oberon`,
        });
      }
      if (containerSet.has(container)) {
        issues.push({
          field: `apps.${app.id}.containers`,
          message: `Duplicate container '${container}' inside app '${app.id}'`,
        });
      }
      containerSet.add(container);

      const prevOwner = containerOwner.get(container);
      if (prevOwner && prevOwner !== app.id) {
        issues.push({
          field: `apps.${app.id}.containers`,
          message: `Container '${container}' belongs to both '${prevOwner}' and '${app.id}'`,
        });
      }
      containerOwner.set(container, app.id);
    }

    const restartOrder = app.restartOrder ?? [...app.containers];
    if (restartOrder.length === 0) {
      issues.push({
        field: `apps.${app.id}.restartOrder`,
        message: 'restartOrder cannot be empty when specified',
      });
    }
    for (const ordered of restartOrder) {
      if (!containerSet.has(ordered)) {
        issues.push({
          field: `apps.${app.id}.restartOrder`,
          message: `Container '${ordered}' in restartOrder is not in containers`,
        });
      }
    }

    const defaultLogContainer = app.defaultLogContainer ?? app.containers[0]!;
    if (!containerSet.has(defaultLogContainer)) {
      issues.push({
        field: `apps.${app.id}.defaultLogContainer`,
        message: `defaultLogContainer '${defaultLogContainer}' is not in containers`,
      });
    }

    normalizedApps.push({
      id: app.id,
      name: app.name,
      containers: [...app.containers],
      restartOrder: [...restartOrder],
      defaultLogContainer,
      atlasMonitors: [...app.atlasMonitors],
      protect: [...new Set(app.protect)],
      restartCooldownSeconds: app.restartCooldownSeconds,
      stopTimeoutSeconds: app.stopTimeoutSeconds,
      healthTimeoutSeconds: app.healthTimeoutSeconds,
      atlasTimeoutSeconds: app.atlasTimeoutSeconds,
    });
  }

  if (issues.length > 0) {
    throw new ConfigValidationError(
      `Invalid apps.yaml: ${issues.map((i) => `${i.field} (${i.message})`).join('; ')}`,
      issues,
    );
  }

  return {
    defaults: parsed.data.defaults,
    apps: normalizedApps,
  };
}

export function loadAppsConfig(filePath: string): AppsConfig {
  const raw = fs.readFileSync(filePath, 'utf8');
  return parseAppsConfig(raw);
}

export function resolveAppTimeouts(app: ManagedApp, defaults: AppsDefaults): AppsDefaults {
  return {
    restartCooldownSeconds: app.restartCooldownSeconds ?? defaults.restartCooldownSeconds,
    stopTimeoutSeconds: app.stopTimeoutSeconds ?? defaults.stopTimeoutSeconds,
    healthTimeoutSeconds: app.healthTimeoutSeconds ?? defaults.healthTimeoutSeconds,
    atlasTimeoutSeconds: app.atlasTimeoutSeconds ?? defaults.atlasTimeoutSeconds,
  };
}

export function getAllManagedContainers(config: AppsConfig): string[] {
  const all: string[] = [];
  for (const app of config.apps) {
    for (const c of app.containers) {
      all.push(c);
    }
  }
  return all;
}

export function findAppById(config: AppsConfig, appId: string): ManagedApp | undefined {
  return config.apps.find((a) => a.id === appId);
}

export function findAppByContainer(config: AppsConfig, containerName: string): ManagedApp | undefined {
  return config.apps.find((a) => a.containers.includes(containerName));
}
