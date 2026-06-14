import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { issueCredential } from './integration-helpers.js';

/**
 * T022 — the OAuth client-credentials path (feature 019, US1, SC-001/FR-002;
 * contracts/public-api-auth.md). Parity with the API-key scheme + the negatives.
 */
describe('US1 — OAuth client-credentials (feature 019)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  /** POST /oauth/token as application/x-www-form-urlencoded. */
  async function tokenRequest(
    form: Record<string, string>,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const res = await fetch(`${h.baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString(),
    });
    const text = await res.text();
    return {
      status: res.status,
      body: text.length > 0 ? (JSON.parse(text) as Record<string, unknown>) : {},
    };
  }

  it('issues an OAUTH_CLIENT, exchanges it for a JWT, and calls the public API', async () => {
    const issued = await issueCredential(h, org.orgId, org.owner.accessToken, {
      kind: 'OAUTH_CLIENT',
      label: 'oauth-app',
      mappedRole: 'HOST',
    });
    expect(issued.status).toBe(201);
    const presented = issued.body['secret'] as string; // keyId.plaintext
    const clientId = issued.body['keyId'] as string;
    const clientSecret = presented.slice(presented.indexOf('.') + 1);

    const token = await tokenRequest({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
    });
    expect(token.status).toBe(200);
    expect(token.body['token_type']).toBe('Bearer');
    expect(typeof token.body['access_token']).toBe('string');
    expect(token.body['expires_in']).toBe(900);
    // The secret never appears in the response.
    expect(JSON.stringify(token.body).includes(clientSecret)).toBe(false);

    // Calling the public API with the JWT → parity with the API key.
    const accessToken = token.body['access_token'] as string;
    const res = await fetch(`${h.baseUrl}/orgs/${org.orgId}/meetings`, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(res.status).toBe(200);
  });

  it('rejects a wrong client secret (401 INVALID_TOKEN)', async () => {
    const issued = await issueCredential(h, org.orgId, org.owner.accessToken, {
      kind: 'OAUTH_CLIENT',
      label: 'oauth-bad',
      mappedRole: 'HOST',
    });
    const clientId = issued.body['keyId'] as string;
    const token = await tokenRequest({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: 'wrong-secret',
    });
    expect(token.status).toBe(401);
    expect(token.body['code']).toBe('INVALID_TOKEN');
  });

  it('rejects a bad grant_type / missing field (400 VALIDATION_FAILED)', async () => {
    const bad = await tokenRequest({
      grant_type: 'password',
      client_id: 'x',
      client_secret: 'y',
    });
    expect(bad.status).toBe(400);
    expect(bad.body['code']).toBe('VALIDATION_FAILED');

    const missing = await tokenRequest({ grant_type: 'client_credentials' });
    expect(missing.status).toBe(400);
  });
});
