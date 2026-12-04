import { z } from 'zod';

const cfTunnelSchema = z.object({
  success: z.boolean(),
  result: z
    .object({
      id: z.string(),
      name: z.string(),
      status: z.string().default('unknown'),
      connections: z
        .array(
          z.object({
            colo_name: z.string().optional(),
            client_version: z.string().optional(),
            opened_at: z.string().optional(),
            is_pending_reconnect: z.boolean().optional(),
          }),
        )
        .default([]),
    })
    .optional(),
});

export interface TunnelStatus {
  name: string;
  status: string;
  connectors: Array<{
    colo: string;
    version: string;
    openedAt?: string;
    pendingReconnect: boolean;
  }>;
}

export class CloudflareTunnelClient {
  constructor(
    private readonly accountId: string,
    private readonly tunnelId: string,
    private readonly apiToken: string,
    private readonly timeoutMs: number = 5000,
  ) {}

  public async getStatus(): Promise<TunnelStatus> {
    const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(this.accountId)}/cfd_tunnel/${encodeURIComponent(this.tunnelId)}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${this.apiToken}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!res.ok) {
      throw new Error(`Cloudflare API returned HTTP ${res.status}`);
    }

    const parsed = cfTunnelSchema.parse(await res.json());
    if (!parsed.success || !parsed.result) {
      throw new Error('Cloudflare API reported failure');
    }

    return {
      name: parsed.result.name,
      status: parsed.result.status,
      connectors: parsed.result.connections.map((c) => ({
        colo: c.colo_name ?? 'unknown',
        version: c.client_version ?? 'unknown',
        openedAt: c.opened_at,
        pendingReconnect: Boolean(c.is_pending_reconnect),
      })),
    };
  }
}
