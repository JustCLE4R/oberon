import type http from 'node:http';
import { describe, expect, it } from 'vitest';
import {
  HealthServer,
  computeHealthPayload,
  createHealthRequestHandler,
} from '../../src/health/server.js';

function invokeHandler(
  handler: ReturnType<typeof createHealthRequestHandler>,
  method: string,
  url: string,
): Promise<{ statusCode: number; headers: Record<string, string>; body: string }> {
  return new Promise((resolve) => {
    const req = { method, url } as http.IncomingMessage;
    let statusCode = 0;
    let headers: Record<string, string> = {};
    const res = {
      writeHead(code: number, hdrs?: Record<string, string>) {
        statusCode = code;
        headers = hdrs ?? {};
        return res;
      },
      end(chunk?: string) {
        resolve({ statusCode, headers, body: chunk ?? '' });
      },
    } as unknown as http.ServerResponse;
    void handler(req, res);
  });
}

describe('/health server', () => {
  it('reports ok, degraded, and down states accurately', async () => {
    const ok = await computeHealthPayload({
      isGatewayReady: () => true,
      checkDockerProxy: async () => true,
      checkAtlas: async () => true,
    });
    expect(ok).toMatchObject({ status: 'ok', service: 'oberon', gateway: 'ok', dockerProxy: 'ok', atlas: 'ok' });

    const degraded = await computeHealthPayload({
      isGatewayReady: () => true,
      checkDockerProxy: async () => true,
      checkAtlas: async () => false,
    });
    expect(degraded).toMatchObject({ status: 'degraded', gateway: 'ok', atlas: 'down' });

    const down = await computeHealthPayload({
      isGatewayReady: () => false,
      checkDockerProxy: async () => true,
      checkAtlas: async () => true,
    });
    expect(down).toMatchObject({ status: 'down', gateway: 'down' });
  });

  it('serves HTTP 200 when ok/degraded, 503 when gateway is down, and 404 for other paths', async () => {
    let gatewayReady = true;
    const handler = createHealthRequestHandler({
      isGatewayReady: () => gatewayReady,
      checkDockerProxy: async () => true,
      checkAtlas: async () => false,
    });

    const res1 = await invokeHandler(handler, 'GET', '/health');
    expect(res1.statusCode).toBe(200);
    expect((JSON.parse(res1.body) as { status: string }).status).toBe('degraded');

    gatewayReady = false;
    const res2 = await invokeHandler(handler, 'GET', '/health');
    expect(res2.statusCode).toBe(503);
    expect((JSON.parse(res2.body) as { status: string }).status).toBe('down');

    const res404 = await invokeHandler(handler, 'GET', '/unknown');
    expect(res404.statusCode).toBe(404);
  });

  it('disables HealthServer when port is 0', async () => {
    const srv = new HealthServer('127.0.0.1', 0, {
      isGatewayReady: () => true,
      checkDockerProxy: async () => true,
      checkAtlas: async () => true,
    });
    expect(await srv.start()).toBeNull();
  });
});
