import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildSlashCommands } from '../../src/discord/registry.js';
import { ArrClient } from '../../src/integrations/arr.js';
import { JellyfinClient } from '../../src/integrations/jellyfin.js';
import { MinecraftClient } from '../../src/integrations/minecraft.js';

describe('Phase 3 integrations', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('registers integration commands only when configured', () => {
    const none = buildSlashCommands({
      jellyfin: false,
      arr: false,
      minecraft: false,
      cloudflare: false,
    }).map((c) => c.name);
    expect(none).toEqual(['atlas', 'app', 'host', 'oberon', 'report']);

    const all = buildSlashCommands({
      jellyfin: true,
      arr: true,
      minecraft: true,
      cloudflare: true,
    }).map((c) => c.name);
    expect(all).toContain('media');
    expect(all).toContain('arr');
    expect(all).toContain('mc');
    expect(all).toContain('tunnel');
  });

  it('fetches Jellyfin, *arr, and MineStatus API data cleanly', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.endsWith('/Sessions')) {
          return new Response(
            JSON.stringify([
              {
                UserName: 'dimas',
                DeviceName: 'Living Room TV',
                NowPlayingItem: { Name: 'Pilot', SeriesName: 'Severance', RunTimeTicks: 1000 },
                PlayState: { PositionTicks: 500, PlayMethod: 'DirectPlay', IsPaused: false },
              },
            ]),
            { status: 200 },
          );
        }
        if (url.includes('/api/v3/queue')) {
          return new Response(
            JSON.stringify({
              records: [
                {
                  title: 'Movie.2026',
                  status: 'downloading',
                  size: 100,
                  sizeleft: 25,
                  timeleft: '00:05:00',
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/mc')) {
          return new Response(
            JSON.stringify({
              online: true,
              version: '1.21.4',
              motd: 'yudistira survival',
              players: { online: 2, max: 20, list: ['dimas', 'alex'] },
            }),
            { status: 200 },
          );
        }
        return new Response('[]', { status: 200 });
      }),
    );

    const jf = new JellyfinClient('http://jellyfin.local:8096', 'jf-key');
    const sessions = await jf.getNowPlaying();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      user: 'dimas',
      title: 'Severance — Pilot',
      progressPercent: 50,
    });

    const arr = new ArrClient([{ name: 'Radarr', url: 'http://radarr.local:7878', apiKey: 'arr-key' }]);
    const queues = await arr.getQueues();
    expect(queues.items[0]).toMatchObject({
      service: 'Radarr',
      title: 'Movie.2026',
      progressPercent: 75,
    });

    const mc = new MinecraftClient({ apiUrl: 'http://minestatus.local/mc', host: null, port: 25565 });
    const mcStatus = await mc.getStatus();
    expect(mcStatus).toMatchObject({
      online: true,
      version: '1.21.4',
      playersOnline: 2,
      playerNames: ['dimas', 'alex'],
    });
  });
});
