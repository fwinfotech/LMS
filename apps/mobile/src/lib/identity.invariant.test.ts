import { describe, expect, it } from 'vitest';

import { getConfig } from './config';
import { resolveTenantId } from './jwt';

function makeToken(claims: Record<string, unknown>): string {
  const b64url = (o: unknown): string =>
    btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(claims)}.sig`;
}

/**
 * TENANT-FROM-TOKEN: authenticated requests must carry the org id from the token's `tenantId` claim,
 * never the constant org id used only to bootstrap the unauthenticated login request. A regression
 * here would silently scope every signed-in user to the demo tenant — a cross-tenant data leak.
 */
describe('identity invariant', () => {
  it('TENANT-FROM-TOKEN: resolved org id is the token tenant, not the login bootstrap constant', () => {
    const realTenant = '11111111-1111-7000-8000-000000000abc';
    const token = makeToken({ sub: 'acc', tenantId: realTenant, role: 'learner' });

    const resolved = resolveTenantId(token);

    expect(resolved).toBe(realTenant);
    expect(resolved).not.toBe(getConfig().loginOrgId);
  });
});
