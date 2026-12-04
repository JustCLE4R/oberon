import { type z, type ZodType } from 'zod';
import {
  type AtlasIncident,
  type AtlasMonitorHistoryResponse,
  type AtlasStatusResponse,
  atlasHealthResponseSchema,
  atlasIncidentSchema,
  atlasIncidentsResponseSchema,
  atlasMonitorHistoryResponseSchema,
  atlasStatusResponseSchema,
} from './types.js';

export class AtlasError extends Error {
  public readonly statusCode: number | null;
  public readonly friendlyMessage: string;

  constructor(friendlyMessage: string, statusCode: number | null = null, cause?: unknown) {
    super(friendlyMessage, { cause });
    this.name = 'AtlasError';
    this.statusCode = statusCode;
    this.friendlyMessage = friendlyMessage;
  }
}

export class AtlasClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private cachedStatus: { data: AtlasStatusResponse; fetchedAt: number } | null = null;
  private readonly cacheTtlMs = 15_000;

  constructor(baseUrl: string, timeoutMs: number = 5000) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.timeoutMs = timeoutMs;
  }

  private async requestJson<T>(path: string, schema: ZodType<T, z.ZodTypeDef, unknown>): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'GET',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        throw new AtlasError(
          `Atlas isn't answering (timed out after ${Math.round(this.timeoutMs / 1000)}s). Try \`/app info atlas\`.`,
          null,
          err,
        );
      }
      throw new AtlasError(
        "Atlas isn't answering (connection failed). Try `/app info atlas`.",
        null,
        err,
      );
    }

    if (!res.ok) {
      throw new AtlasError(
        `Atlas isn't answering (HTTP ${res.status}). Try \`/app info atlas\`.`,
        res.status,
      );
    }

    let raw: unknown;
    try {
      raw = await res.json();
    } catch (err) {
      throw new AtlasError(
        "Atlas isn't answering (invalid JSON response). Try `/app info atlas`.",
        res.status,
        err,
      );
    }

    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      throw new AtlasError(
        "Atlas isn't answering (unexpected API shape). Try `/app info atlas`.",
        res.status,
      );
    }
    return parsed.data;
  }

  public async getStatus(options: { useCache?: boolean } = {}): Promise<AtlasStatusResponse> {
    const now = Date.now();
    if (
      options.useCache &&
      this.cachedStatus &&
      now - this.cachedStatus.fetchedAt < this.cacheTtlMs
    ) {
      return this.cachedStatus.data;
    }
    const status = await this.requestJson('/api/v1/status', atlasStatusResponseSchema);
    this.cachedStatus = { data: status, fetchedAt: now };
    return status;
  }

  public async getIncidents(days: number = 7, monitorId?: string): Promise<AtlasIncident[]> {
    const params = new URLSearchParams({ days: String(days) });
    if (monitorId) params.set('monitor', monitorId);
    const url = `${this.baseUrl}/api/v1/incidents?${params.toString()}`;

    let res: Response;
    try {
      res = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (err) {
      throw new AtlasError(
        "Atlas isn't answering (incidents request failed). Try `/app info atlas`.",
        null,
        err,
      );
    }
    if (!res.ok) {
      throw new AtlasError(
        `Atlas isn't answering (HTTP ${res.status}). Try \`/app info atlas\`.`,
        res.status,
      );
    }
    let raw: unknown;
    try {
      raw = await res.json();
    } catch (err) {
      throw new AtlasError(
        "Atlas isn't answering (invalid JSON response). Try `/app info atlas`.",
        res.status,
        err,
      );
    }

    if (Array.isArray(raw)) {
      const parsedArr = atlasIncidentSchema.array().safeParse(raw);
      if (!parsedArr.success) {
        throw new AtlasError(
          "Atlas isn't answering (unexpected incidents shape). Try `/app info atlas`.",
          res.status,
        );
      }
      return parsedArr.data;
    }

    const parsedObj = atlasIncidentsResponseSchema.safeParse(raw);
    if (!parsedObj.success) {
      throw new AtlasError(
        "Atlas isn't answering (unexpected incidents shape). Try `/app info atlas`.",
        res.status,
      );
    }
    return parsedObj.data.incidents;
  }

  public async getMonitorHistory(
    monitorId: string,
    range: string = '24h',
  ): Promise<AtlasMonitorHistoryResponse> {
    const params = new URLSearchParams({ range });
    return this.requestJson(
      `/api/v1/monitors/${encodeURIComponent(monitorId)}/history?${params.toString()}`,
      atlasMonitorHistoryResponseSchema,
    );
  }

  public async checkHealth(): Promise<{ ok: boolean; status: string }> {
    const data = await this.requestJson('/api/v1/health', atlasHealthResponseSchema);
    return { ok: data.status.toLowerCase() === 'ok', status: data.status };
  }

  public async ping(): Promise<number> {
    const start = performance.now();
    await this.getStatus();
    return Math.round(performance.now() - start);
  }
}
