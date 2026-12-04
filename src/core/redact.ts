export interface RedactResult {
  text: string;
  count: number;
}

const REDACTED_MARKER = '[redacted]';

const ENV_KEY_PATTERN =
  /(\b[A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|API_?KEY|PRIVATE|CREDENTIAL|DATABASE_URL)\b|\b[A-Z0-9_]*_PASS(?:_[A-Z0-9_]+)?\b|\bPASS\b)(\s*[:=]\s*)("[^"\r\n]*"|'[^'\r\n]*'|[^\s,;]+)/gi;

const JSON_KEY_PATTERN =
  /("(?:[a-z0-9_-]*(?:token|secret|password|api_?key|private|credential|database_url)|pass(?:word)?)"\s*:\s*)("(?:[^"\\]|\\.)*")/gi;

const DISCORD_TOKEN_PATTERN = /\b(?:mfa\.[A-Za-z0-9_-]{20,}|[MN][A-Za-z0-9_-]{23,28}\.[A-Za-z0-9_-]{6,7}\.[A-Za-z0-9_-]{27,})\b/g;
const DISCORD_WEBHOOK_PATTERN = /https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+/gi;
const TELEGRAM_TOKEN_PATTERN = /\b\d{8,11}:[A-Za-z0-9_-]{30,}\b/g;
const AUTH_HEADER_PATTERN = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/-]+=*/gi;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const URL_CREDENTIALS_PATTERN = /\b([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/\s:@]+:[^/\s@]+)(@)/g;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_TS_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;
const CONFIG_LINE_HINT = /(?:[:=]|^\s*(?:export\s+)?[A-Z0-9_]{2,}|"(?:key|value|secret|auth|hash|salt|seed|signature|signing|webhook|dsn|uri)")/i;
const HIGH_ENTROPY_TOKEN = /\b[A-Za-z0-9+/_-]{32,}={0,2}/g;

function shannonEntropy(str: string): number {
  const counts = new Map<string, number>();
  for (const ch of str) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  for (const c of counts.values()) {
    const p = c / str.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function isLikelySecretToken(candidate: string): boolean {
  if (candidate === REDACTED_MARKER || candidate.includes(REDACTED_MARKER)) return false;
  if (UUID_PATTERN.test(candidate)) return false;
  if (ISO_TS_PATTERN.test(candidate)) return false;
  // Avoid redacting pure lowercase words/paths or repeated characters
  if (/^[a-z_-]+$/.test(candidate)) return false;
  if (/^[0-9]+$/.test(candidate)) return false;
  const hasMixedClasses =
    (/[a-z]/.test(candidate) && /[A-Z]/.test(candidate)) ||
    (/[a-zA-Z]/.test(candidate) && /\d/.test(candidate)) ||
    /^[0-9a-f]{32,}$/i.test(candidate);
  if (!hasMixedClasses) return false;
  return shannonEntropy(candidate) >= 3.2;
}

export class Redactor {
  private readonly literals: string[];
  private readonly customPatterns: RegExp[];

  constructor(knownSecrets: string[] = [], customPatterns: RegExp[] = []) {
    const unique = new Set(
      knownSecrets
        .map((s) => s.trim())
        .filter((s) => s.length >= 4),
    );
    this.literals = [...unique].sort((a, b) => b.length - a.length);
    this.customPatterns = customPatterns.map((r) => {
      const flags = r.flags.includes('g') ? r.flags : `${r.flags}g`;
      return new RegExp(r.source, flags);
    });
  }

  public redact(input: string): RedactResult {
    if (!input) return { text: input, count: 0 };

    let count = 0;
    let text = input;

    // 1. Known literal secrets first
    for (const secret of this.literals) {
      if (text.includes(secret)) {
        const parts = text.split(secret);
        count += parts.length - 1;
        text = parts.join(REDACTED_MARKER);
      }
    }

    const replaceCounted = (pattern: RegExp, replacer: (...args: string[]) => string): void => {
      pattern.lastIndex = 0;
      text = text.replace(pattern, (...args: unknown[]) => {
        const strArgs = args.slice(0, -2).map((v) => String(v ?? ''));
        const next = replacer(...strArgs);
        if (next !== strArgs[0]) {
          count += 1;
        }
        return next;
      });
    };

    // 2. Discord webhooks, bot tokens, Telegram tokens, JWTs
    replaceCounted(DISCORD_WEBHOOK_PATTERN, (match) => {
      const idx = match.indexOf('/api/webhooks/');
      return idx >= 0 ? `${match.slice(0, idx)}/api/webhooks/${REDACTED_MARKER}` : REDACTED_MARKER;
    });
    replaceCounted(DISCORD_TOKEN_PATTERN, () => REDACTED_MARKER);
    replaceCounted(TELEGRAM_TOKEN_PATTERN, () => REDACTED_MARKER);
    replaceCounted(JWT_PATTERN, () => REDACTED_MARKER);

    // 3. Authorization headers and URL credentials
    replaceCounted(AUTH_HEADER_PATTERN, (_full, scheme) => `${scheme} ${REDACTED_MARKER}`);
    replaceCounted(URL_CREDENTIALS_PATTERN, (_full, prefix, _creds, at) => `${prefix}${REDACTED_MARKER}${at}`);

    // 4. JSON secret fields
    replaceCounted(JSON_KEY_PATTERN, (_full, prefix, val) => {
      if (val === `"${REDACTED_MARKER}"`) return `${prefix}${val}`;
      return `${prefix}"${REDACTED_MARKER}"`;
    });

    // 5. KEY=value / KEY: value
    replaceCounted(ENV_KEY_PATTERN, (full, key, sep, val) => {
      if (val.includes(REDACTED_MARKER)) return full;
      // Avoid redacting empty quoted strings
      if (val === '""' || val === "''") return full;
      return `${key}${sep}${REDACTED_MARKER}`;
    });

    // 6. Custom REDACT_PATTERNS
    for (const pattern of this.customPatterns) {
      replaceCounted(pattern, (match) => (match === REDACTED_MARKER ? match : REDACTED_MARKER));
    }

    // 7. Long high-entropy strings on config-like lines
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!;
      if (!CONFIG_LINE_HINT.test(line)) continue;
      // Skip obvious URL paths without creds unless token-like query param
      HIGH_ENTROPY_TOKEN.lastIndex = 0;
      lines[i] = line.replace(HIGH_ENTROPY_TOKEN, (token, offset: number) => {
        // Ignore HTTP/file paths like /api/v1/monitors/...
        const prevChar = offset > 0 ? line[offset - 1] : '';
        if (prevChar === '/') {
          return token;
        }
        if (isLikelySecretToken(token)) {
          count += 1;
          return REDACTED_MARKER;
        }
        return token;
      });
    }
    text = lines.join('\n');

    return { text, count };
  }
}
