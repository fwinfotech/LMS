import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { CONFIG_ENV_VARS, loadConfig } from './config';

describe('loadConfig (config boundary)', () => {
  it('applies safe defaults when the env is empty', () => {
    const c = loadConfig({});
    expect(c.databaseUrl).toBeUndefined();
    expect(c.port).toBe(3000);
    expect(c.corsOrigins).toBe(true);
    expect(c.logLevel).toBe('info');
    expect(c.rateLimitMax).toBe(300);
    expect(c.rateLimitWindow).toBe('1 minute');
    expect(c.metricsEnabled).toBe(true);
    expect(c.shutdownTimeoutMs).toBe(10_000);
  });

  it('parses explicit values', () => {
    const c = loadConfig({
      DATABASE_URL: 'postgres://x',
      PORT: '8080',
      CORS_ORIGINS: 'https://a.com, https://b.com',
      LOG_LEVEL: 'debug',
      RATE_LIMIT_MAX: '50',
      RATE_LIMIT_WINDOW: '10 seconds',
      METRICS_ENABLED: 'false',
      SHUTDOWN_TIMEOUT_MS: '5000',
    });
    expect(c.databaseUrl).toBe('postgres://x');
    expect(c.port).toBe(8080);
    expect(c.corsOrigins).toEqual(['https://a.com', 'https://b.com']);
    expect(c.logLevel).toBe('debug');
    expect(c.rateLimitMax).toBe(50);
    expect(c.rateLimitWindow).toBe('10 seconds');
    expect(c.metricsEnabled).toBe(false);
    expect(c.shutdownTimeoutMs).toBe(5000);
  });

  it('accepts common boolean spellings', () => {
    expect(loadConfig({ METRICS_ENABLED: '1' }).metricsEnabled).toBe(true);
    expect(loadConfig({ METRICS_ENABLED: 'on' }).metricsEnabled).toBe(true);
    expect(loadConfig({ METRICS_ENABLED: '0' }).metricsEnabled).toBe(false);
    expect(loadConfig({ METRICS_ENABLED: 'no' }).metricsEnabled).toBe(false);
  });

  it('rejects invalid values loudly (never silently coerces)', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(/PORT/);
    expect(() => loadConfig({ PORT: '-1' })).toThrow(/PORT/);
    expect(() => loadConfig({ RATE_LIMIT_MAX: '1.5' })).toThrow(/RATE_LIMIT_MAX/);
    expect(() => loadConfig({ LOG_LEVEL: 'shout' })).toThrow(/LOG_LEVEL/);
    expect(() => loadConfig({ METRICS_ENABLED: 'maybe' })).toThrow(/boolean/);
  });

  it('treats empty strings as unset (defaults apply)', () => {
    const c = loadConfig({ PORT: '', LOG_LEVEL: '', RATE_LIMIT_WINDOW: '' });
    expect(c.port).toBe(3000);
    expect(c.logLevel).toBe('info');
    expect(c.rateLimitWindow).toBe('1 minute');
  });

  // SC-006: .env.example completeness audit — every variable loadConfig reads is documented.
  it('.env.example documents every variable loadConfig reads', () => {
    const envExamplePath = fileURLToPath(new URL('../../../.env.example', import.meta.url));
    const text = readFileSync(envExamplePath, 'utf8');
    for (const name of CONFIG_ENV_VARS) {
      expect(text, `${name} must be documented in .env.example`).toMatch(
        new RegExp(`^\\s*#?\\s*${name}=`, 'm'),
      );
    }
  });
});
