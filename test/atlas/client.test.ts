import { afterEach, describe, expect, it, vi } from 'vitest';
import { AtlasClient, AtlasError } from '../../src/atlas/client.js';

describe('AtlasClient', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns friendly AtlasError on HTTP errors, bad JSON, connection failure, or timeout', async () => {
    // 1. Bad JSON
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{not-valid-json', { status: 200 })),
    );
    const client = new AtlasClient('http://atlas.local:3000', 1000);
    await expect(client.getStatus()).rejects.toThrow(AtlasError);
    await expect(client.getStatus()).rejects.toThrow(/invalid JSON/);

    // 2. HTTP 502
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Bad Gateway', { status: 502 })),
    );
    await expect(client.getStatus()).rejects.toThrow(/HTTP 502/);

    // 3. TimeoutError
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const err = new Error('The operation was aborted due to timeout');
        err.name = 'TimeoutError';
        throw err;
      }),
    );
    await expect(client.getStatus()).rejects.toThrow(/timed out/);

    // 4. Connection failure
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );
    await expect(client.getStatus()).rejects.toThrow(/connection failed/);
  });
});
