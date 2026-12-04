import { z } from 'zod';

const jellyfinSessionSchema = z.object({
  Id: z.string().optional(),
  UserName: z.string().default('Unknown'),
  Client: z.string().default(''),
  DeviceName: z.string().default(''),
  NowPlayingItem: z
    .object({
      Name: z.string(),
      SeriesName: z.string().optional(),
      Type: z.string().optional(),
      RunTimeTicks: z.number().optional(),
    })
    .optional(),
  PlayState: z
    .object({
      PositionTicks: z.number().optional(),
      IsPaused: z.boolean().optional(),
      PlayMethod: z.string().optional(),
    })
    .optional(),
  TranscodingInfo: z
    .object({
      IsVideoDirect: z.boolean().optional(),
      IsAudioDirect: z.boolean().optional(),
    })
    .optional(),
});

const jellyfinLatestItemSchema = z.object({
  Id: z.string(),
  Name: z.string(),
  SeriesName: z.string().optional(),
  Type: z.string().default('Item'),
  ProductionYear: z.number().optional(),
  DateCreated: z.string().optional(),
});

export interface JellyfinSession {
  user: string;
  title: string;
  device: string;
  progressPercent: number | null;
  paused: boolean;
  playMethod: string;
}

export interface JellyfinLatestItem {
  name: string;
  type: string;
  year?: number;
  addedAt?: string;
}

export class JellyfinClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;

  constructor(baseUrl: string, apiKey: string, timeoutMs: number = 5000) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.apiKey = apiKey;
    this.timeoutMs = timeoutMs;
  }

  private async request<T>(path: string, method: 'GET' | 'POST' = 'GET'): Promise<T | null> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        'X-Emby-Token': this.apiKey,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`Jellyfin returned HTTP ${res.status}`);
    }
    if (res.status === 204) return null;
    const text = await res.text();
    return text ? (JSON.parse(text) as T) : null;
  }

  public async getNowPlaying(): Promise<JellyfinSession[]> {
    const raw = await this.request<unknown>('/Sessions');
    const parsed = jellyfinSessionSchema.array().parse(raw ?? []);
    return parsed
      .filter((s) => Boolean(s.NowPlayingItem))
      .map((s) => {
        const item = s.NowPlayingItem!;
        const title = item.SeriesName ? `${item.SeriesName} — ${item.Name}` : item.Name;
        const pos = s.PlayState?.PositionTicks ?? 0;
        const total = item.RunTimeTicks ?? 0;
        const progressPercent = total > 0 ? Math.min(100, Math.round((pos / total) * 100)) : null;
        const method =
          s.PlayState?.PlayMethod ??
          (s.TranscodingInfo && !s.TranscodingInfo.IsVideoDirect ? 'Transcode' : 'DirectPlay');

        return {
          user: s.UserName,
          title,
          device: s.DeviceName || s.Client || 'Unknown device',
          progressPercent,
          paused: Boolean(s.PlayState?.IsPaused),
          playMethod: method,
        };
      });
  }

  public async getLatest(limit: number = 10): Promise<JellyfinLatestItem[]> {
    const raw = await this.request<unknown>(`/Items/Latest?Limit=${limit}`);
    const parsed = jellyfinLatestItemSchema.array().parse(raw ?? []);
    return parsed.slice(0, limit).map((item) => ({
      name: item.SeriesName ? `${item.SeriesName} — ${item.Name}` : item.Name,
      type: item.Type,
      year: item.ProductionYear,
      addedAt: item.DateCreated,
    }));
  }

  public async triggerScan(): Promise<void> {
    await this.request('/Library/Refresh', 'POST');
  }
}
