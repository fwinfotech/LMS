import { describe, expect, it } from 'vitest';

import { loadConfig } from '../config';
import { buildLoggerOptions, genReqId, REDACT_PATHS } from './logging';

describe('logging options', () => {
  it('honors the configured log level', () => {
    const opts = buildLoggerOptions(loadConfig({ LOG_LEVEL: 'debug' }));
    expect(opts.level).toBe('debug');
    expect(buildLoggerOptions(loadConfig({})).level).toBe('info');
  });

  it('redacts auth headers, cookies, and dev principal headers', () => {
    const redact = REDACT_PATHS;
    expect(redact).toContain('req.headers.authorization');
    expect(redact).toContain('req.headers.cookie');
    expect(redact).toContain('req.headers["x-account-id"]');
    expect(redact).toContain('req.headers["x-workspace-id"]');
    expect(redact).toContain('req.headers["x-role"]');
  });

  it('serializers log only method/url/id for a request — never a full body', () => {
    const opts = buildLoggerOptions(loadConfig({}));
    const reqSer = opts.serializers?.req as (r: unknown) => Record<string, unknown>;
    const out = reqSer({
      id: 'abc',
      method: 'POST',
      url: '/v1/nodes',
      body: { secret: 'do-not-log' },
      headers: { authorization: 'Bearer x' },
    });
    expect(out).toEqual({ id: 'abc', method: 'POST', url: '/v1/nodes' });
    expect(JSON.stringify(out)).not.toContain('do-not-log');
    expect(JSON.stringify(out)).not.toContain('Bearer');
  });

  it('the redact censor replaces, not exposes, the value', () => {
    const opts = buildLoggerOptions(loadConfig({}));
    expect(opts.redact).toMatchObject({ censor: '[REDACTED]' });
  });
});

describe('genReqId', () => {
  it('mints a fresh id when no correlation header is present', () => {
    const id = genReqId({ headers: {} });
    expect(typeof id).toBe('string');
    expect(id.length).toBeGreaterThan(0);
  });

  it('reuses a sane inbound correlation header', () => {
    const id = genReqId({ headers: { 'x-request-id': 'trace-123' } });
    expect(id).toBe('trace-123');
  });
});
