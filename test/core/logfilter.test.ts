import { describe, expect, it } from 'vitest';
import { MAX_INLINE_LOG_CHARS, filterLogLines, formatLogsForDiscord } from '../../src/core/logfilter.js';
import { Redactor } from '../../src/core/redact.js';

describe('logfilter', () => {
  const sample = [
    '2026-12-04T10:00:00Z INFO Server started on port 3000',
    '2026-12-04T10:00:01Z WARN Cache miss for user-1',
    '2026-12-04T10:00:02Z ERROR Failed to connect to DB_PASS=secret123',
    '2026-12-04T10:00:03Z INFO Healthcheck ok',
  ].join('\n');

  it('filters by plain text (case-insensitive) and errorsOnly', () => {
    expect(filterLogLines(sample, { filter: 'healthcheck' })).toBe(
      '2026-12-04T10:00:03Z INFO Healthcheck ok',
    );
    expect(filterLogLines(sample, { errorsOnly: true })).toBe(
      '2026-12-04T10:00:02Z ERROR Failed to connect to DB_PASS=secret123',
    );
  });

  it('redacts secrets and switches to attachment mode above ~1800 chars', () => {
    const redactor = new Redactor();
    const inline = formatLogsForDiscord(sample, redactor);
    expect(inline.mode).toBe('inline');
    expect(inline.redactedCount).toBe(1);
    expect(inline.content).not.toContain('secret123');

    const huge = Array.from({ length: 60 }, (_, i) => `2026-12-04T10:00:00Z INFO line-${i} padding-text-to-grow`).join('\n');
    expect(huge.length).toBeGreaterThan(MAX_INLINE_LOG_CHARS);
    const attached = formatLogsForDiscord(huge, redactor);
    expect(attached.mode).toBe('attachment');
    expect(attached.lineCount).toBe(60);
  });
});
