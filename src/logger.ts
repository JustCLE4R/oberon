import pino, { type Logger } from 'pino';

export function createLogger(level: string = 'info'): Logger {
  return pino({
    level,
    base: { service: 'oberon' },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: [
        'token',
        'secret',
        'password',
        'apiKey',
        'DISCORD_TOKEN',
        'headers.authorization',
        'headers["x-api-key"]',
        'headers["x-emby-token"]',
        '*.token',
        '*.secret',
        '*.password',
        '*.apiKey',
      ],
      censor: '[redacted]',
    },
  });
}
