import { z } from 'zod';

export const atlasMonitorStatusSchema = z.enum(['up', 'degraded', 'down', 'unknown', 'paused']);
export type AtlasMonitorStatus = z.infer<typeof atlasMonitorStatusSchema>;

// Atlas reports a monitor as { state, uptime: { h24, d7, d30, d90 }, lastChangedAt }.
// Map that onto Oberon's flat field names; the flat names are still accepted as-is.
type RawRecord = Record<string, unknown>;
const isRecord = (v: unknown): v is RawRecord => typeof v === 'object' && v !== null && !Array.isArray(v);

function normalizeMonitor(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  const uptime = isRecord(raw.uptime) ? raw.uptime : {};
  return {
    ...raw,
    status: raw.status ?? raw.state,
    uptime24h: raw.uptime24h ?? uptime.h24,
    uptime7d: raw.uptime7d ?? uptime.d7,
    uptime30d: raw.uptime30d ?? uptime.d30,
    uptime90d: raw.uptime90d ?? uptime.d90,
    since: raw.since ?? raw.lastChangedAt,
  };
}

function normalizeIncident(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  return { ...raw, error: raw.error ?? raw.initialError };
}

function normalizeHistoryPoint(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  return { ...raw, status: raw.status ?? raw.state };
}

const atlasMonitorObjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  group: z.string().optional().default('General'),
  status: atlasMonitorStatusSchema.catch('unknown'),
  uptime24h: z.number().nullable().optional(),
  uptime7d: z.number().nullable().optional(),
  uptime30d: z.number().nullable().optional(),
  uptime90d: z.number().nullable().optional(),
  latencyMs: z.number().nullable().optional(),
  p95LatencyMs: z.number().nullable().optional(),
  since: z.string().nullable().optional(),
  public: z.boolean().optional().default(true),
});

export const atlasMonitorSummarySchema = z.preprocess(normalizeMonitor, atlasMonitorObjectSchema);
export type AtlasMonitorSummary = z.infer<typeof atlasMonitorObjectSchema>;

export const atlasStatusResponseSchema = z.object({
  overall: z.enum(['operational', 'partial', 'major', 'unknown']).catch('unknown'),
  updatedAt: z.string().optional(),
  monitors: z.array(atlasMonitorSummarySchema).default([]),
});

export type AtlasStatusResponse = z.infer<typeof atlasStatusResponseSchema>;

const atlasIncidentObjectSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  monitorId: z.string(),
  monitorName: z.string().optional(),
  startedAt: z.string(),
  endedAt: z.string().nullable().optional(),
  durationSeconds: z.number().nullable().optional(),
  error: z.string().nullable().optional(),
});

export const atlasIncidentSchema = z.preprocess(normalizeIncident, atlasIncidentObjectSchema);
export type AtlasIncident = z.infer<typeof atlasIncidentObjectSchema>;

export const atlasIncidentsResponseSchema = z.object({
  incidents: z.array(atlasIncidentSchema).default([]),
});

export const atlasHistoryPointSchema = z.preprocess(
  normalizeHistoryPoint,
  z.object({
    timestamp: z.string(),
    status: atlasMonitorStatusSchema.catch('unknown'),
    latencyMs: z.number().nullable().optional(),
  }),
);

export const atlasMonitorHistoryResponseSchema = z.object({
  monitor: atlasMonitorSummarySchema.optional(),
  points: z.array(atlasHistoryPointSchema).default([]),
  incidents: z.array(atlasIncidentSchema).optional().default([]),
});

export type AtlasMonitorHistoryResponse = z.infer<typeof atlasMonitorHistoryResponseSchema>;

export const atlasHealthResponseSchema = z.object({
  status: z.string(),
});
