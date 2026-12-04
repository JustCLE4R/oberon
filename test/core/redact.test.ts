import { describe, expect, it } from 'vitest';
import { Redactor } from '../../src/core/redact.js';

describe('Redactor', () => {
  const redactor = new Redactor(['my-known-api-secret-value'], [/CUSTOM_KEY_\d+/]);

  it('redacts Discord tokens, webhooks, Telegram tokens, Bearer/Basic, JWTs, URL creds, KEY=value, and high-entropy config lines', () => {
    const sample = [
      'bot token: MTIzNDU2Nzg5MDEyMzQ1Njc4.AbCdEf.GhIjKlMnOpQrStUvWxYz1234567890',
      'mfa token: mfa.XkLmNoPqRsTuVwXyZ0123456789abcd',
      'webhook: https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz',
      'tg: 123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw',
      'Authorization: Bearer sk_live_51N9x8y7z6a5b4c3d2e1f0',
      'Authorization: Basic dXNlcjpwYXNzd29yZA==',
      'jwt=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NSJ9.dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk',
      'DATABASE_URL=postgres://admin:s3cr3tPass@db.internal:5432/prod',
      'REDIS_PASSWORD=hunter2',
      'API_KEY: "super-secret-val"',
      '{"client_secret": "very-secret-json-value"}',
      'KNOWN=my-known-api-secret-value',
      'custom=CUSTOM_KEY_42',
      'SIGNING_SALT=a9F3kL8pQ2zX7vB4nM1cW6rT0yH5jD9e',
    ].join('\n');

    const res = redactor.redact(sample);
    expect(res.count).toBeGreaterThanOrEqual(13);
    expect(res.text).not.toContain('GhIjKlMnOpQrStUvWxYz1234567890');
    expect(res.text).not.toContain('mfa.XkLmNoPqRsTuVwXyZ0123456789abcd');
    expect(res.text).not.toContain('AbCdEfGhIjKlMnOpQrStUvWxYz');
    expect(res.text).not.toContain('AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw');
    expect(res.text).not.toContain('sk_live_51N9x8y7z6a5b4c3d2e1f0');
    expect(res.text).not.toContain('dXNlcjpwYXNzd29yZA==');
    expect(res.text).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(res.text).not.toContain('admin:s3cr3tPass');
    expect(res.text).not.toContain('hunter2');
    expect(res.text).not.toContain('super-secret-val');
    expect(res.text).not.toContain('very-secret-json-value');
    expect(res.text).not.toContain('my-known-api-secret-value');
    expect(res.text).not.toContain('CUSTOM_KEY_42');
    expect(res.text).not.toContain('a9F3kL8pQ2zX7vB4nM1cW6rT0yH5jD9e');
  });

  it('does not falsely redact normal timestamps, UUIDs, HTTP paths, or normal prose', () => {
    const normal = [
      '2026-12-04T12:00:00.123Z INFO GET /api/v1/monitors/rhea-api/history 200 14ms',
      'requestId=550e8400-e29b-41d4-a716-446655440000 status=passed bypass=false',
      'compass direction=north container=tools-backend',
    ].join('\n');

    const res = redactor.redact(normal);
    expect(res.count).toBe(0);
    expect(res.text).toBe(normal);
  });
});
