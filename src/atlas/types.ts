import { z } from 'zod';

export const atlasMonitorStatusSchema = z.enum(['up', 'degraded', 'down', 'unknown', 'paused']);
export type AtlasMonitorStatus = z.infer<typeof atlasMonitorStatusSchema>;

export const atlasMonitorSummarySchema = z.object({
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

export type AtlasMonitorSummary = z.infer<typeof atlasMonitorSummarySchema>;

export const atlasStatusResponseSchema = z.object({
  overall: z.enum(['operational', 'partial', 'major', 'unknown']).catch('unknown'),
  updatedAt: z.string().optional(),
  monitors: z.array(atlasMonitorSummarySchema).default([]),
});

export type AtlasStatusResponse = z.infer<typeof atlasStatusResponseSchema>;

export const atlasIncidentSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  monitorId: z.string(),
  monitorName: z.string().optional(),
  startedAt: z.string(),
  endedAt: z.string().nullable().optional(),
  durationSeconds: z.number().nullable().optional(),
  error: z.string().nullable().optional(),
});

export type AtlasIncident = z.infer<typeof atlasIncidentSchema>;

export const atlasIncidentsResponseSchema = z.object({
  incidents: z.array(atlasIncidentSchema).default([]),
});

export const atlasHistoryPointSchema = z.object({
  timestamp: z.string(),
  status: atlasMonitorStatusSchema.catch('unknown'),
  latencyMs: z.number().nullable().optional(),
});

export const atlasMonitorHistoryResponseSchema = z.object({
  monitor: atlasMonitorSummarySchema.optional(),
  points: z.array(atlasHistoryPointSchema).default([]),
  incidents: z.array(atlasIncidentSchema).optional().default([]),
});

export type AtlasMonitorHistoryResponse = z.infer<typeof atlasMonitorHistoryResponseSchema>;

export const atlasHealthResponseSchema = z.object({
  status: z.string(),
});
