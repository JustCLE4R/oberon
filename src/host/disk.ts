import fs from 'node:fs/promises';

export interface DiskUsageEntry {
  mountPath: string;
  displayPath: string;
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
  usedPercent: number;
}

export function formatWatchDisplayPath(watchPath: string): string {
  if (watchPath === '/host/root') return '/';
  if (watchPath.startsWith('/host/')) {
    return watchPath.slice('/host'.length) || '/';
  }
  return watchPath;
}

export async function readDiskUsage(watchPaths: string[]): Promise<DiskUsageEntry[]> {
  const results: DiskUsageEntry[] = [];

  for (const target of watchPaths) {
    try {
      const stats = await fs.statfs(target);
      const bsize = Number(stats.bsize);
      const blocks = Number(stats.blocks);
      const bfree = Number(stats.bfree);
      const bavail = Number(stats.bavail);

      const totalBytes = blocks * bsize;
      const freeBytes = bavail * bsize;
      const usedBytes = Math.max(0, (blocks - bfree) * bsize);
      const denom = usedBytes + freeBytes;
      const usedPercent = denom > 0 ? (usedBytes / denom) * 100 : 0;

      results.push({
        mountPath: target,
        displayPath: formatWatchDisplayPath(target),
        totalBytes,
        usedBytes,
        freeBytes,
        usedPercent,
      });
    } catch {
      // Path unavailable (e.g., optional mount or non-Linux dev host) — omit cleanly
    }
  }

  return results;
}
