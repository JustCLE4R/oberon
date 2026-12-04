const DURATION_UNITS_MS: Record<string, number> = {
  s: 1000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

export function parseDurationMs(input: string): number | null {
  const trimmed = input.trim().toLowerCase();
  const match = /^(\d+)([smhd])$/.exec(trimmed);
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = match[2]!;
  const multiplier = DURATION_UNITS_MS[unit];
  if (!multiplier || !Number.isFinite(amount) || amount <= 0) return null;
  return amount * multiplier;
}

export function parseDurationSeconds(input: string): number | null {
  const ms = parseDurationMs(input);
  return ms === null ? null : Math.floor(ms / 1000);
}

export function formatDurationSeconds(totalSeconds: number): string {
  const secs = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(secs / 86400);
  const hours = Math.floor((secs % 86400) / 3600);
  const minutes = Math.floor((secs % 3600) / 60);
  const remSeconds = secs % 60;

  if (days > 0) {
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  if (minutes > 0) {
    return remSeconds > 0 ? `${minutes}m ${remSeconds}s` : `${minutes}m`;
  }
  return `${remSeconds}s`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['KB', 'MB', 'GB', 'TB', 'PB'];
  let value = bytes;
  let idx = -1;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  const formatted = value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2);
  return `${formatted} ${units[idx]}`;
}

const SPARK_CHARS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'] as const;

export function renderSparkline(values: number[]): string {
  if (values.length === 0) return '—';
  const finite = values.map((v) => (Number.isFinite(v) && v >= 0 ? v : 0));
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  if (max === min) {
    return finite.map(() => SPARK_CHARS[0]).join('');
  }
  return finite
    .map((v) => {
      const ratio = (v - min) / (max - min);
      const idx = Math.min(SPARK_CHARS.length - 1, Math.max(0, Math.round(ratio * (SPARK_CHARS.length - 1))));
      return SPARK_CHARS[idx]!;
    })
    .join('');
}

export function renderProgressBar(percent: number, width: number = 12): string {
  const clamped = Math.max(0, Math.min(100, percent));
  const filled = Math.round((clamped / 100) * width);
  return `${'█'.repeat(filled)}${'░'.repeat(Math.max(0, width - filled))}`;
}
