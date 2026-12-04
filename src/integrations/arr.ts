import { z } from 'zod';

export type ArrServiceName = 'Sonarr' | 'Radarr' | 'Prowlarr' | 'Bazarr';

export interface ArrServiceConfig {
  name: ArrServiceName;
  url: string;
  apiKey: string;
}

const arrQueueRecordSchema = z.object({
  title: z.string().default('Unknown'),
  status: z.string().default('queued'),
  size: z.number().default(0),
  sizeleft: z.number().default(0),
  timeleft: z.string().optional(),
});

const arrQueueResponseSchema = z.object({
  records: z.array(arrQueueRecordSchema).default([]),
});

const arrHealthItemSchema = z.object({
  type: z.string().default('warning'),
  message: z.string(),
});

const sonarrCalendarItemSchema = z.object({
  title: z.string().optional(),
  airDateUtc: z.string().optional(),
  seasonNumber: z.number().optional(),
  episodeNumber: z.number().optional(),
  series: z.object({ title: z.string() }).optional(),
});

const radarrCalendarItemSchema = z.object({
  title: z.string(),
  inCinemas: z.string().optional(),
  digitalRelease: z.string().optional(),
  physicalRelease: z.string().optional(),
});

export interface ArrQueueItem {
  service: 'Sonarr' | 'Radarr';
  title: string;
  progressPercent: number;
  eta: string;
  status: string;
}

export interface ArrUpcomingItem {
  service: 'Sonarr' | 'Radarr';
  title: string;
  dateIso: string;
}

export interface ArrHealthWarning {
  service: ArrServiceName;
  type: string;
  message: string;
}

export class ArrClient {
  constructor(
    private readonly services: ArrServiceConfig[],
    private readonly timeoutMs: number = 5000,
  ) {}

  private async fetchJson<T>(service: ArrServiceConfig, path: string): Promise<T> {
    const base = service.url.replace(/\/+$/, '');
    const res = await fetch(`${base}${path}`, {
      method: 'GET',
      headers: {
        'X-Api-Key': service.apiKey,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`${service.name} returned HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  }

  public async getQueues(): Promise<{ items: ArrQueueItem[]; errors: string[] }> {
    const items: ArrQueueItem[] = [];
    const errors: string[] = [];

    for (const svc of this.services) {
      if (svc.name !== 'Sonarr' && svc.name !== 'Radarr') continue;
      try {
        const raw = await this.fetchJson<unknown>(svc, '/api/v3/queue?pageSize=20');
        const parsed = arrQueueResponseSchema.parse(raw);
        for (const rec of parsed.records) {
          const pct =
            rec.size > 0
              ? Math.max(0, Math.min(100, Math.round(((rec.size - rec.sizeleft) / rec.size) * 100)))
              : 0;
          items.push({
            service: svc.name,
            title: rec.title,
            progressPercent: pct,
            eta: rec.timeleft ?? 'unknown',
            status: rec.status,
          });
        }
      } catch (err) {
        errors.push(`${svc.name}: ${err instanceof Error ? err.message : 'unavailable'}`);
      }
    }

    return { items, errors };
  }

  public async getUpcoming(days: number = 7): Promise<{ items: ArrUpcomingItem[]; errors: string[] }> {
    const items: ArrUpcomingItem[] = [];
    const errors: string[] = [];
    const start = new Date();
    const end = new Date(start.getTime() + days * 86_400_000);
    const qs = `start=${encodeURIComponent(start.toISOString())}&end=${encodeURIComponent(end.toISOString())}`;

    for (const svc of this.services) {
      if (svc.name === 'Sonarr') {
        try {
          const raw = await this.fetchJson<unknown>(svc, `/api/v3/calendar?${qs}&includeSeries=true`);
          const parsed = sonarrCalendarItemSchema.array().parse(raw);
          for (const ep of parsed) {
            const epTag =
              ep.seasonNumber !== undefined && ep.episodeNumber !== undefined
                ? `S${String(ep.seasonNumber).padStart(2, '0')}E${String(ep.episodeNumber).padStart(2, '0')}`
                : '';
            const label = [ep.series?.title, epTag, ep.title].filter(Boolean).join(' · ');
            items.push({
              service: 'Sonarr',
              title: label || 'Episode',
              dateIso: ep.airDateUtc ?? start.toISOString(),
            });
          }
        } catch (err) {
          errors.push(`Sonarr: ${err instanceof Error ? err.message : 'unavailable'}`);
        }
      } else if (svc.name === 'Radarr') {
        try {
          const raw = await this.fetchJson<unknown>(svc, `/api/v3/calendar?${qs}`);
          const parsed = radarrCalendarItemSchema.array().parse(raw);
          for (const movie of parsed) {
            const dateIso =
              movie.digitalRelease ??
              movie.physicalRelease ??
              movie.inCinemas ??
              start.toISOString();
            items.push({
              service: 'Radarr',
              title: movie.title,
              dateIso,
            });
          }
        } catch (err) {
          errors.push(`Radarr: ${err instanceof Error ? err.message : 'unavailable'}`);
        }
      }
    }

    items.sort((a, b) => a.dateIso.localeCompare(b.dateIso));
    return { items, errors };
  }

  public async getHealth(): Promise<{ warnings: ArrHealthWarning[]; errors: string[] }> {
    const warnings: ArrHealthWarning[] = [];
    const errors: string[] = [];

    for (const svc of this.services) {
      const endpoint =
        svc.name === 'Prowlarr'
          ? '/api/v1/health'
          : svc.name === 'Bazarr'
            ? '/api/system/health'
            : '/api/v3/health';
      try {
        const raw = await this.fetchJson<unknown>(svc, endpoint);
        const list = Array.isArray(raw)
          ? raw
          : typeof raw === 'object' && raw !== null && 'data' in raw && Array.isArray((raw as { data: unknown }).data)
            ? (raw as { data: unknown[] }).data
            : [];
        const parsed = arrHealthItemSchema.array().parse(list);
        for (const item of parsed) {
          warnings.push({
            service: svc.name,
            type: item.type,
            message: item.message,
          });
        }
      } catch (err) {
        errors.push(`${svc.name}: ${err instanceof Error ? err.message : 'unavailable'}`);
      }
    }

    return { warnings, errors };
  }
}
