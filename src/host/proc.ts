import fs from 'node:fs/promises';
import path from 'node:path';

export interface HostLoadAvg {
  load1: number;
  load5: number;
  load15: number;
}

export interface HostMemInfo {
  totalBytes: number;
  availableBytes: number;
  usedBytes: number;
  usedPercent: number;
  swapTotalBytes: number;
  swapFreeBytes: number;
  swapUsedBytes: number;
}

export function parseProcUptime(content: string): number | null {
  const first = content.trim().split(/\s+/)[0];
  if (!first) return null;
  const val = Number(first);
  return Number.isFinite(val) && val >= 0 ? Math.floor(val) : null;
}

export function parseProcLoadAvg(content: string): HostLoadAvg | null {
  const parts = content.trim().split(/\s+/);
  if (parts.length < 3) return null;
  const load1 = Number(parts[0]);
  const load5 = Number(parts[1]);
  const load15 = Number(parts[2]);
  if (![load1, load5, load15].every((n) => Number.isFinite(n))) return null;
  return { load1, load5, load15 };
}

export function parseProcMemInfo(content: string): HostMemInfo | null {
  const map = new Map<string, number>();
  for (const line of content.split('\n')) {
    const match = /^([A-Za-z0-9_()]+):\s+(\d+)\s*kB/i.exec(line.trim());
    if (match) {
      map.set(match[1]!, Number(match[2]) * 1024);
    }
  }

  const totalBytes = map.get('MemTotal');
  if (!totalBytes || totalBytes <= 0) return null;

  const availableBytes =
    map.get('MemAvailable') ??
    (map.get('MemFree') ?? 0) + (map.get('Buffers') ?? 0) + (map.get('Cached') ?? 0);
  const usedBytes = Math.max(0, totalBytes - availableBytes);
  const usedPercent = (usedBytes / totalBytes) * 100;

  const swapTotalBytes = map.get('SwapTotal') ?? 0;
  const swapFreeBytes = map.get('SwapFree') ?? 0;
  const swapUsedBytes = Math.max(0, swapTotalBytes - swapFreeBytes);

  return {
    totalBytes,
    availableBytes,
    usedBytes,
    usedPercent,
    swapTotalBytes,
    swapFreeBytes,
    swapUsedBytes,
  };
}

async function readTextSafe(filePath: string): Promise<string | null> {
  try {
    return await fs.readFile(filePath, 'utf8');
  } catch {
    return null;
  }
}

export async function readHostProc(procDir: string = '/host/proc'): Promise<{
  uptimeSeconds: number | null;
  loadAvg: HostLoadAvg | null;
  memory: HostMemInfo | null;
}> {
  const [uptimeRaw, loadRaw, memRaw] = await Promise.all([
    readTextSafe(path.join(procDir, 'uptime')),
    readTextSafe(path.join(procDir, 'loadavg')),
    readTextSafe(path.join(procDir, 'meminfo')),
  ]);

  return {
    uptimeSeconds: uptimeRaw ? parseProcUptime(uptimeRaw) : null,
    loadAvg: loadRaw ? parseProcLoadAvg(loadRaw) : null,
    memory: memRaw ? parseProcMemInfo(memRaw) : null,
  };
}
