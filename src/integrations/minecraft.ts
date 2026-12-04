import net from 'node:net';
import { z } from 'zod';

export interface MinecraftStatus {
  online: boolean;
  version?: string;
  motd?: string;
  playersOnline: number;
  playersMax: number;
  playerNames: string[];
}

const mineStatusApiSchema = z.object({
  online: z.boolean(),
  version: z.union([z.string(), z.object({ name: z.string() })]).optional(),
  motd: z
    .union([z.string(), z.object({ clean: z.array(z.string()).optional(), raw: z.string().optional() })])
    .optional(),
  players: z
    .object({
      online: z.number().default(0),
      max: z.number().default(0),
      list: z
        .array(z.union([z.string(), z.object({ name: z.string() })]))
        .optional()
        .default([]),
    })
    .optional(),
});

function encodeVarInt(value: number): Buffer {
  const bytes: number[] = [];
  let v = value >>> 0;
  do {
    let temp = v & 0x7f;
    v >>>= 7;
    if (v !== 0) temp |= 0x80;
    bytes.push(temp);
  } while (v !== 0);
  return Buffer.from(bytes);
}

function readVarInt(buf: Buffer, offset: number): { value: number; nextOffset: number } | null {
  let numRead = 0;
  let result = 0;
  let pos = offset;
  while (pos < buf.length) {
    const read = buf[pos]!;
    pos += 1;
    result |= (read & 0x7f) << (7 * numRead);
    numRead += 1;
    if (numRead > 5) return null;
    if ((read & 0x80) === 0) {
      return { value: result, nextOffset: pos };
    }
  }
  return null;
}

function extractMotdText(motd: unknown): string {
  if (typeof motd === 'string') return motd;
  if (motd && typeof motd === 'object' && 'text' in motd) {
    const m = motd as { text?: unknown; extra?: unknown[] };
    const extra = Array.isArray(m.extra)
      ? m.extra.map((e) => extractMotdText(e)).join('')
      : '';
    return `${typeof m.text === 'string' ? m.text : ''}${extra}`;
  }
  return '';
}

export class MinecraftClient {
  constructor(
    private readonly options: {
      apiUrl: string | null;
      host: string | null;
      port: number;
      timeoutMs?: number;
    },
  ) {}

  public async getStatus(): Promise<MinecraftStatus> {
    if (this.options.apiUrl) {
      return this.fetchFromApi(this.options.apiUrl);
    }
    if (this.options.host) {
      return this.pingServer(this.options.host, this.options.port);
    }
    throw new Error('Minecraft integration is not configured');
  }

  private async fetchFromApi(apiUrl: string): Promise<MinecraftStatus> {
    const res = await fetch(apiUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(this.options.timeoutMs ?? 5000),
    });
    if (!res.ok) {
      throw new Error(`MineStatus API returned HTTP ${res.status}`);
    }
    const raw = (await res.json()) as unknown;
    const parsed = mineStatusApiSchema.parse(raw);

    const version =
      typeof parsed.version === 'string' ? parsed.version : parsed.version?.name;
    const motd =
      typeof parsed.motd === 'string'
        ? parsed.motd
        : parsed.motd?.clean?.join(' ') ?? parsed.motd?.raw;
    const playerNames = (parsed.players?.list ?? []).map((p) =>
      typeof p === 'string' ? p : p.name,
    );

    return {
      online: parsed.online,
      version,
      motd,
      playersOnline: parsed.players?.online ?? 0,
      playersMax: parsed.players?.max ?? 0,
      playerNames,
    };
  }

  // Read-only Minecraft Server List Ping (SLP), never RCON
  private async pingServer(host: string, port: number): Promise<MinecraftStatus> {
    const timeoutMs = this.options.timeoutMs ?? 5000;
    return new Promise((resolve) => {
      const socket = net.createConnection({ host, port });
      const chunks: Buffer[] = [];
      let settled = false;

      const finish = (status: MinecraftStatus): void => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve(status);
      };

      socket.setTimeout(timeoutMs);
      socket.on('timeout', () => finish({ online: false, playersOnline: 0, playersMax: 0, playerNames: [] }));
      socket.on('error', () => finish({ online: false, playersOnline: 0, playersMax: 0, playerNames: [] }));

      socket.on('connect', () => {
        const hostBuf = Buffer.from(host, 'utf8');
        const portBuf = Buffer.alloc(2);
        portBuf.writeUInt16BE(port, 0);
        const handshakePayload = Buffer.concat([
          encodeVarInt(0x00),
          encodeVarInt(763),
          encodeVarInt(hostBuf.length),
          hostBuf,
          portBuf,
          encodeVarInt(1), // status next state
        ]);
        const handshakePacket = Buffer.concat([
          encodeVarInt(handshakePayload.length),
          handshakePayload,
        ]);
        const statusReq = Buffer.from([0x01, 0x00]);
        socket.write(Buffer.concat([handshakePacket, statusReq]));
      });

      socket.on('data', (chunk) => {
        chunks.push(chunk);
        const full = Buffer.concat(chunks);
        const lenInfo = readVarInt(full, 0);
        if (!lenInfo) return;
        if (full.length < lenInfo.nextOffset + lenInfo.value) return;

        const packetId = readVarInt(full, lenInfo.nextOffset);
        if (!packetId || packetId.value !== 0x00) {
          finish({ online: false, playersOnline: 0, playersMax: 0, playerNames: [] });
          return;
        }
        const jsonLen = readVarInt(full, packetId.nextOffset);
        if (!jsonLen) return;
        const jsonStr = full
          .subarray(jsonLen.nextOffset, jsonLen.nextOffset + jsonLen.value)
          .toString('utf8');
        try {
          const data = JSON.parse(jsonStr) as {
            version?: { name?: string };
            description?: unknown;
            players?: { online?: number; max?: number; sample?: Array<{ name?: string }> };
          };
          finish({
            online: true,
            version: data.version?.name,
            motd: extractMotdText(data.description).trim(),
            playersOnline: data.players?.online ?? 0,
            playersMax: data.players?.max ?? 0,
            playerNames: (data.players?.sample ?? [])
              .map((p) => p.name)
              .filter((n): n is string => Boolean(n)),
          });
        } catch {
          finish({ online: false, playersOnline: 0, playersMax: 0, playerNames: [] });
        }
      });
    });
  }
}
