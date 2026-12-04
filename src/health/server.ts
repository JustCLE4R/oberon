import http from 'node:http';
import { type AtlasClient } from '../atlas/client.js';
import { type DockerProxyClient } from '../docker/client.js';

export type ComponentHealth = 'ok' | 'down';

export interface HealthPayload {
  status: 'ok' | 'degraded' | 'down';
  service: 'oberon';
  timestamp: string;
  gateway: ComponentHealth;
  dockerProxy: ComponentHealth;
  atlas: ComponentHealth;
  uptimeSeconds: number;
}

export interface HealthDependencies {
  isGatewayReady: () => boolean;
  checkDockerProxy: () => Promise<boolean>;
  checkAtlas: () => Promise<boolean>;
  startedAtMs?: number;
}

export async function computeHealthPayload(deps: HealthDependencies): Promise<HealthPayload> {
  const gatewayOk = deps.isGatewayReady();
  const [proxyOk, atlasOk] = await Promise.all([
    deps.checkDockerProxy().catch(() => false),
    deps.checkAtlas().catch(() => false),
  ]);

  let status: HealthPayload['status'] = 'ok';
  if (!gatewayOk) {
    status = 'down';
  } else if (!proxyOk || !atlasOk) {
    status = 'degraded';
  }

  const startedAt = deps.startedAtMs ?? Date.now();
  return {
    status,
    service: 'oberon',
    timestamp: new Date().toISOString(),
    gateway: gatewayOk ? 'ok' : 'down',
    dockerProxy: proxyOk ? 'ok' : 'down',
    atlas: atlasOk ? 'ok' : 'down',
    uptimeSeconds: Math.max(0, Math.floor((Date.now() - startedAt) / 1000)),
  };
}

export function createHealthRequestHandler(
  deps: HealthDependencies,
): (req: http.IncomingMessage, res: http.ServerResponse) => Promise<void> {
  return async (req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      const payload = await computeHealthPayload(deps);
      const code = payload.status === 'down' ? 503 : 200;
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  };
}

export class HealthServer {
  private server: http.Server | null = null;
  private boundPort: number | null = null;

  constructor(
    private readonly host: string,
    private readonly port: number,
    private readonly deps: HealthDependencies,
  ) {}

  public async start(): Promise<number | null> {
    if (this.port === 0) return null;

    const handler = createHealthRequestHandler(this.deps);
    this.server = http.createServer((req, res) => {
      void handler(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(this.port, this.host, () => {
        const addr = this.server!.address();
        this.boundPort = typeof addr === 'object' && addr ? addr.port : this.port;
        resolve();
      });
    });

    return this.boundPort;
  }

  public getPort(): number | null {
    return this.boundPort;
  }

  public async stop(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>((resolve) => {
      this.server!.close(() => resolve());
    });
    this.server = null;
    this.boundPort = null;
  }
}

export function createHealthDependencies(
  isGatewayReady: () => boolean,
  docker: DockerProxyClient,
  atlas: AtlasClient,
  startedAtMs: number = Date.now(),
): HealthDependencies {
  return {
    isGatewayReady,
    checkDockerProxy: async () => {
      try {
        await docker.ping();
        return true;
      } catch {
        return false;
      }
    },
    checkAtlas: async () => {
      try {
        const health = await atlas.checkHealth();
        return health.ok;
      } catch {
        return false;
      }
    },
    startedAtMs,
  };
}
