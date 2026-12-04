import { type Redactor } from '../core/redact.js';

export interface HeartbeatPayload {
  status: 'up' | 'fail';
  msg?: string;
}

export async function pushAtlasHeartbeat(
  atlasBaseUrl: string,
  token: string,
  payload: HeartbeatPayload,
  redactor: Redactor,
  timeoutMs: number = 5000,
): Promise<boolean> {
  const base = atlasBaseUrl.replace(/\/+$/, '');
  const params = new URLSearchParams({ status: payload.status });
  if (payload.msg) {
    const redacted = redactor.redact(payload.msg).text.slice(0, 140);
    params.set('msg', redacted);
  }

  const url = `${base}/api/v1/heartbeat/${encodeURIComponent(token)}?${params.toString()}`;
  const res = await fetch(url, {
    method: 'GET',
    signal: AbortSignal.timeout(timeoutMs),
  });
  return res.ok;
}
