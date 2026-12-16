import { describe, expect, it } from 'vitest';
import { createTraceId, redactLogSecrets } from './traceId';

describe('createTraceId', () => {
  it('generates short unique correlation IDs matching Rust resolve_trace_id constraints', () => {
    const id1 = createTraceId('tami');
    const id2 = createTraceId('tami');
    expect(id1).toMatch(/^tami-[0-9a-z]+-[0-9a-z]{6}$/);
    expect(id2).toMatch(/^tami-[0-9a-z]+-[0-9a-z]{6}$/);
    expect(id1).not.toBe(id2);
    expect(id1.length).toBeLessThanOrEqual(64);
  });

  it('sanitizes invalid prefix characters', () => {
    const id = createTraceId('  bad prefix!@#  ');
    expect(id).toMatch(/^bad-prefix-[0-9a-z]+-[0-9a-z]{6}$/);
    expect(id).toMatch(/^[A-Za-z0-9._-]+$/);
  });
});

describe('redactLogSecrets', () => {
  it('redacts tami_sk_ tokens, Bearer headers, and explicit extra secrets', () => {
    const raw =
      'Auth failed for Bearer tami_sk_live_abc123XYZ and Bearer jwt.tok-99/== with extra my-secret-99';
    const clean = redactLogSecrets(raw, ['my-secret-99']);
    expect(clean).not.toContain('tami_sk_live_abc123XYZ');
    expect(clean).not.toContain('jwt.tok-99/==');
    expect(clean).not.toContain('my-secret-99');
    expect(clean).toContain('Bearer [REDACTED]');
  });

  it('redacts JSON, query-string, header, and env key/value secrets without touching token_count', () => {
    const json = '{"api_key":"sk-123","apiKey": "sk-456","token":"tok-789","token_count":42}';
    const cleanJson = redactLogSecrets(json);
    expect(cleanJson).not.toContain('sk-123');
    expect(cleanJson).not.toContain('sk-456');
    expect(cleanJson).not.toContain('tok-789');
    expect(cleanJson).toContain('"token_count":42');
    expect(cleanJson).toContain('"api_key":"[REDACTED]"');

    const query = 'https://example.com/v1?api_key=abc123&model=flux&token=xyz987';
    const cleanQuery = redactLogSecrets(query);
    expect(cleanQuery).not.toContain('abc123');
    expect(cleanQuery).not.toContain('xyz987');
    expect(cleanQuery).toBe('https://example.com/v1?api_key=[REDACTED]&model=flux&token=[REDACTED]');

    const header = 'x-api-key: secret-header-val\nAuthorization: Basic dXNlcjpwYXNz';
    const cleanHeader = redactLogSecrets(header);
    expect(cleanHeader).not.toContain('secret-header-val');
    expect(cleanHeader).not.toContain('dXNlcjpwYXNz');
    expect(cleanHeader).toContain('x-api-key: [REDACTED]');
    expect(cleanHeader).toContain('Authorization: [REDACTED]');

    const env = 'Authorization: Bearer tami_sk_live_999 FLOW_ROUTER_API_KEY=fr-secret-1 TAMI_API_KEY="tami_sk_env_2"';
    const cleanEnv = redactLogSecrets(env);
    expect(cleanEnv).not.toContain('tami_sk_live_999');
    expect(cleanEnv).not.toContain('fr-secret-1');
    expect(cleanEnv).not.toContain('tami_sk_env_2');
    expect(cleanEnv).toContain('Authorization: Bearer [REDACTED]');
    expect(cleanEnv).toContain('FLOW_ROUTER_API_KEY=[REDACTED]');
    expect(cleanEnv).toContain('TAMI_API_KEY="[REDACTED]"');
  });

  it('is idempotent when called multiple times', () => {
    const samples = [
      'err api_key=secret&token=tok123',
      'Authorization: Bearer tami_sk_live_abc123',
      'Authorization: Basic dXNlcjpwYXNz',
      '{"api_key":"sk-123","token":"tok-456"}',
      'x-api-key: secret-header-val',
    ];
    for (const sample of samples) {
      const once = redactLogSecrets(sample, ['extra-secret']);
      const twice = redactLogSecrets(once, ['extra-secret']);
      expect(twice).toBe(once);
      expect(once).not.toContain('[REDACTED]]');
    }
  });
});
