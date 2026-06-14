import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { resetApiEnvCache } from '../src/config/env.js';
import { issueApiKey } from './integration-helpers.js';

/**
 * T051 — the rate-limit behavior (feature 019, US6, SC-010, FR-005). Drives
 * public-API calls past the per-credential allowance → typed 429 + Retry-After;
 * within-limit succeeds; per-credential isolation. A low limit is configured via env.
 */
describe('US6 — public-API rate limiting (feature 019)', () => {
  let h: Harness;
  let org: TestOrg;
  const prev = process.env['INTEGRATION_RATE_LIMIT_PER_MIN'];

  beforeAll(async () => {
    process.env['INTEGRATION_RATE_LIMIT_PER_MIN'] = '3';
    resetApiEnvCache();
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
    if (prev === undefined) {
      delete process.env['INTEGRATION_RATE_LIMIT_PER_MIN'];
    } else {
      process.env['INTEGRATION_RATE_LIMIT_PER_MIN'] = prev;
    }
    resetApiEnvCache();
  });

  it('AS1: over-limit → typed 429 RATE_LIMIT_EXCEEDED + Retry-After; within-limit succeeds', async () => {
    const key = await issueApiKey(h, org, { mappedRole: 'HOST' });
    const call = (): Promise<{ status: number; body: Record<string, unknown>; headers: Headers }> =>
      api(h, 'GET', `/orgs/${org.orgId}/meetings`, { token: key.secret });

    // The limit is 3/min → first 3 succeed, the 4th is 429.
    expect((await call()).status).toBe(200);
    expect((await call()).status).toBe(200);
    expect((await call()).status).toBe(200);
    const over = await call();
    expect(over.status).toBe(429);
    expect(over.body['code']).toBe('RATE_LIMIT_EXCEEDED');
    const details = over.body['details'] as Record<string, unknown>;
    expect(typeof details['retryAfterSeconds']).toBe('number');
    expect(details['limit']).toBe(3);
    expect(over.headers.get('retry-after')).not.toBeNull();
  });

  it('per-credential isolation: one credential exhausting does not throttle another', async () => {
    const a = await issueApiKey(h, org, { mappedRole: 'HOST' });
    const b = await issueApiKey(h, org, { mappedRole: 'HOST' });
    // Exhaust credential A.
    for (let i = 0; i < 3; i += 1) {
      await api(h, 'GET', `/orgs/${org.orgId}/meetings`, { token: a.secret });
    }
    const aOver = await api(h, 'GET', `/orgs/${org.orgId}/meetings`, { token: a.secret });
    expect(aOver.status).toBe(429);
    // Credential B is unaffected.
    const bOk = await api(h, 'GET', `/orgs/${org.orgId}/meetings`, { token: b.secret });
    expect(bOk.status).toBe(200);
  });

  it('human sessions are NOT rate-limited by this guard', async () => {
    for (let i = 0; i < 6; i += 1) {
      const res = await api(h, 'GET', `/orgs/${org.orgId}/meetings`, {
        token: org.owner.accessToken,
      });
      expect(res.status).toBe(200);
    }
  });
});
