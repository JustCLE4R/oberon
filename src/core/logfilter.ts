import { type Redactor } from './redact.js';

export interface LogFilterOptions {
  filter?: string;
  errorsOnly?: boolean;
}

const ERROR_LINE_PATTERN = /\b(error|err|fatal|panic|exception|traceback|crit(?:ical)?|emerg(?:ency)?|fail(?:ed|ure)?)\b|"level"\s*:\s*(?:50|60|"error"|"fatal")/i;

export function filterLogLines(rawText: string, options: LogFilterOptions = {}): string {
  const lines = rawText.split(/\r?\n/);
  const query = options.filter?.trim().toLowerCase();

  const filtered = lines.filter((line) => {
    if (line.length === 0) return false;
    if (options.errorsOnly && !ERROR_LINE_PATTERN.test(line)) {
      return false;
    }
    if (query && !line.toLowerCase().includes(query)) {
      return false;
    }
    return true;
  });

  return filtered.join('\n');
}

export interface FormattedLogs {
  mode: 'empty' | 'inline' | 'attachment';
  content: string;
  redactedCount: number;
  lineCount: number;
}

export const MAX_INLINE_LOG_CHARS = 1800;

export function formatLogsForDiscord(
  rawText: string,
  redactor: Redactor,
  options: LogFilterOptions = {},
): FormattedLogs {
  const filtered = filterLogLines(rawText, options);
  if (!filtered.trim()) {
    return {
      mode: 'empty',
      content: '',
      redactedCount: 0,
      lineCount: 0,
    };
  }

  const { text, count } = redactor.redact(filtered);
  const lineCount = text.split('\n').length;

  if (text.length <= MAX_INLINE_LOG_CHARS) {
    return {
      mode: 'inline',
      content: text,
      redactedCount: count,
      lineCount,
    };
  }

  return {
    mode: 'attachment',
    content: text,
    redactedCount: count,
    lineCount,
  };
}
