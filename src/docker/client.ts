import { type z, type ZodType } from 'zod';
import { decodeDockerLogStream } from './log-stream.js';
import {
  type DockerContainerInspect,
  type DockerContainerSummary,
  type DockerEvent,
  type DockerPruneResult,
  type DockerStatsRaw,
  type DockerSystemDf,
  type DockerVersion,
  dockerContainerInspectSchema,
  dockerContainerSummarySchema,
  dockerEventSchema,
  dockerPruneResultSchema,
  dockerStatsSchema,
  dockerSystemDfSchema,
  dockerVersionSchema,
} from './types.js';

export class DockerProxyError extends Error {
  public readonly statusCode: number | null;
  public readonly friendlyMessage: string;

  constructor(friendlyMessage: string, statusCode: number | null = null, cause?: unknown) {
    super(friendlyMessage, { cause });
    this.name = 'DockerProxyError';
    this.statusCode = statusCode;
    this.friendlyMessage = friendlyMessage;
  }
}

export interface DockerLogsOptions {
  tail?: number;
  sinceSeconds?: number;
  timestamps?: boolean;
  isTty?: boolean;
}

export class DockerProxyClient {
  private readonly baseUrl: string;
  private readonly defaultTimeoutMs: number;

  constructor(baseUrl: string, defaultTimeoutMs: number = 5000) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.defaultTimeoutMs = defaultTimeoutMs;
  }

  private async requestRaw(
    method: 'GET' | 'POST',
    path: string,
    timeoutMs: number = this.defaultTimeoutMs,
  ): Promise<Response> {
    const url = `${this.baseUrl}${path}`;
    try {
      const res = await fetch(url, {
        method,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        if (res.status === 403) {
          throw new DockerProxyError('Docker proxy denied this operation (403).', 403);
        }
        if (res.status === 404) {
          throw new DockerProxyError('Container not found in Docker.', 404);
        }
        throw new DockerProxyError(`Docker proxy returned HTTP ${res.status}.`, res.status);
      }
      return res;
    } catch (err) {
      if (err instanceof DockerProxyError) throw err;
      if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        const secs = Math.round(timeoutMs / 1000);
        throw new DockerProxyError(`Docker proxy didn't answer in ${secs}s.`, null, err);
      }
      throw new DockerProxyError("Docker proxy isn't reachable.", null, err);
    }
  }

  private async requestJson<T>(
    method: 'GET' | 'POST',
    path: string,
    schema: ZodType<T, z.ZodTypeDef, unknown>,
    timeoutMs: number = this.defaultTimeoutMs,
  ): Promise<T> {
    const res = await this.requestRaw(method, path, timeoutMs);
    let data: unknown;
    try {
      data = await res.json();
    } catch (err) {
      throw new DockerProxyError('Docker proxy returned invalid JSON.', res.status, err);
    }
    const parsed = schema.safeParse(data);
    if (!parsed.success) {
      throw new DockerProxyError('Docker proxy response had an unexpected format.', res.status);
    }
    return parsed.data;
  }

  public async ping(): Promise<number> {
    const start = performance.now();
    await this.requestRaw('GET', '/_ping');
    return Math.round(performance.now() - start);
  }

  public async getVersion(): Promise<DockerVersion> {
    return this.requestJson('GET', '/version', dockerVersionSchema);
  }

  public async listContainers(all: boolean = true): Promise<DockerContainerSummary[]> {
    const qs = all ? '?all=1' : '';
    return this.requestJson('GET', `/containers/json${qs}`, dockerContainerSummarySchema.array());
  }

  public async inspectContainer(name: string): Promise<DockerContainerInspect> {
    return this.requestJson(
      'GET',
      `/containers/${encodeURIComponent(name)}/json`,
      dockerContainerInspectSchema,
    );
  }

  public async getContainerLogs(name: string, options: DockerLogsOptions = {}): Promise<string> {
    const tail = options.tail ?? 50;
    const params = new URLSearchParams({
      stdout: '1',
      stderr: '1',
      tail: String(tail),
      timestamps: options.timestamps === false ? '0' : '1',
    });
    if (options.sinceSeconds && options.sinceSeconds > 0) {
      const sinceEpoch = Math.floor(Date.now() / 1000) - options.sinceSeconds;
      params.set('since', String(sinceEpoch));
    }

    const res = await this.requestRaw(
      'GET',
      `/containers/${encodeURIComponent(name)}/logs?${params.toString()}`,
      15_000,
    );
    const arrayBuf = await res.arrayBuffer();
    return decodeDockerLogStream(Buffer.from(arrayBuf), options.isTty ?? false);
  }

  public async getContainerStats(name: string): Promise<DockerStatsRaw> {
    return this.requestJson(
      'GET',
      `/containers/${encodeURIComponent(name)}/stats?stream=false`,
      dockerStatsSchema,
      Math.max(this.defaultTimeoutMs, 8000),
    );
  }

  public async restartContainer(name: string, stopTimeoutSeconds: number = 10): Promise<void> {
    const timeoutMs = Math.max(this.defaultTimeoutMs, (stopTimeoutSeconds + 15) * 1000);
    await this.requestRaw(
      'POST',
      `/containers/${encodeURIComponent(name)}/restart?t=${stopTimeoutSeconds}`,
      timeoutMs,
    );
  }

  public async startContainer(name: string): Promise<void> {
    await this.requestRaw(
      'POST',
      `/containers/${encodeURIComponent(name)}/start`,
      Math.max(this.defaultTimeoutMs, 15_000),
    );
  }

  public async stopContainer(name: string, stopTimeoutSeconds: number = 10): Promise<void> {
    const timeoutMs = Math.max(this.defaultTimeoutMs, (stopTimeoutSeconds + 15) * 1000);
    await this.requestRaw(
      'POST',
      `/containers/${encodeURIComponent(name)}/stop?t=${stopTimeoutSeconds}`,
      timeoutMs,
    );
  }

  public async getEvents(sinceUnix: number, untilUnix: number): Promise<DockerEvent[]> {
    const params = new URLSearchParams({
      since: String(sinceUnix),
      until: String(untilUnix),
    });
    const res = await this.requestRaw('GET', `/events?${params.toString()}`, 10_000);
    const body = await res.text();
    const events: DockerEvent[] = [];
    for (const line of body.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = dockerEventSchema.safeParse(JSON.parse(trimmed));
        if (parsed.success) {
          events.push(parsed.data);
        }
      } catch {
        // Ignore malformed NDJSON line
      }
    }
    return events;
  }

  public async getSystemDf(): Promise<DockerSystemDf> {
    return this.requestJson('GET', '/system/df', dockerSystemDfSchema, 15_000);
  }

  public async pruneImages(): Promise<DockerPruneResult> {
    return this.requestJson('POST', '/images/prune', dockerPruneResultSchema, 30_000);
  }

  public async pruneBuildCache(): Promise<DockerPruneResult> {
    return this.requestJson('POST', '/build/prune', dockerPruneResultSchema, 30_000);
  }
}
