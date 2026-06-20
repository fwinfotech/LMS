/**
 * Feature 026 — Trust Center (@Public, SC-007). The unauthenticated GET returns ONLY the
 * org's currently-effective published agreements (greatest version whose effectiveFrom <=
 * now); RETIRED agreements + future-dated versions are excluded; one org's read never leaks
 * another's. No auth is required.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  createLegalAgreement,
  publishLegalVersion,
} from './legal-agreement-helpers.js';

interface TrustAgreement {
  key: string;
  agreementType: string;
  name: string;
  version: number;
  effectiveFrom: string;
  bodyI18nKey: string;
  bodyByLocale: Record<string, string> | null;
}

describe('Legal-agreement Trust Center (@Public, SC-007)', () => {
  let h: Harness;
  let orgA: TestOrg;
  let orgB: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    orgA = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  function trustCenter(orgId: string) {
    // NOTE: no token — the route is @Public.
    return api(h, 'GET', `/trust-center/${orgId}/agreements`);
  }

  it('INVARIANT: returns the currently-effective version (the latest effective, not a future one)', async () => {
    const created = await createLegalAgreement(h, orgA, orgA.owner.accessToken, {
      key: 'tc.tos',
      agreementType: 'TOS',
    });
    const id = created.body['id'] as string;
    // v2 effective in the past → becomes the currently-effective version.
    await publishLegalVersion(h, orgA, orgA.owner.accessToken, id, {
      version: 2,
      effectiveFrom: '2026-01-02T00:00:00.000Z',
    });
    // v3 future-dated → must NOT be returned as effective.
    await publishLegalVersion(h, orgA, orgA.owner.accessToken, id, {
      version: 3,
      effectiveFrom: '2099-01-01T00:00:00.000Z',
    });

    const res = await trustCenter(orgA.orgId);
    expect(res.status).toBe(200);
    const items = res.body['agreements'] as TrustAgreement[];
    const tos = items.find((a) => a.key === 'tc.tos');
    expect(tos).toBeDefined();
    expect(tos!.version).toBe(2); // currently-effective, not the future v3
    expect(tos!.agreementType).toBe('TOS');
    expect(tos!.bodyByLocale).not.toBeNull();
    // Content-only — never an acceptance or an org id field.
    expect(tos).not.toHaveProperty('acceptedByAccountId');
    expect(res.body).not.toHaveProperty('acceptances');
  });

  it('INVARIANT: a RETIRED agreement is excluded from the Trust Center', async () => {
    const created = await createLegalAgreement(h, orgA, orgA.owner.accessToken, {
      key: 'tc.retired',
    });
    const id = created.body['id'] as string;
    await api(h, 'POST', `/orgs/${orgA.orgId}/legal-agreements/${id}/retire`, {
      token: orgA.owner.accessToken,
    });
    const res = await trustCenter(orgA.orgId);
    const keys = (res.body['agreements'] as TrustAgreement[]).map((a) => a.key);
    expect(keys).not.toContain('tc.retired');
  });

  it('INVARIANT: a future-only agreement (no effective version yet) is excluded', async () => {
    await createLegalAgreement(h, orgA, orgA.owner.accessToken, {
      key: 'tc.future',
      effectiveFrom: '2099-01-01T00:00:00.000Z',
    });
    const res = await trustCenter(orgA.orgId);
    const keys = (res.body['agreements'] as TrustAgreement[]).map((a) => a.key);
    expect(keys).not.toContain('tc.future');
  });

  it("INVARIANT: org A's Trust Center read NEVER leaks org B's agreements", async () => {
    await createLegalAgreement(h, orgB, orgB.owner.accessToken, {
      key: 'tc.b_only',
    });
    const res = await trustCenter(orgA.orgId);
    const keys = (res.body['agreements'] as TrustAgreement[]).map((a) => a.key);
    expect(keys).not.toContain('tc.b_only');
    // And org B's own read shows it.
    const resB = await trustCenter(orgB.orgId);
    const keysB = (resB.body['agreements'] as TrustAgreement[]).map((a) => a.key);
    expect(keysB).toContain('tc.b_only');
  });

  it('INVARIANT: an unknown org id yields an empty list (never leaks existence, no auth)', async () => {
    const res = await trustCenter('00000000-0000-0000-0000-000000000000');
    expect(res.status).toBe(200);
    expect(res.body['agreements']).toEqual([]);
  });
});
