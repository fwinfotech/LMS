/**
 * Feature 026 — US1 (MONOTONIC-VERSION). An admin authors an agreement (+v1), publishes v2
 * (strictly greater), is refused a non-monotonic publish (<= latest) with 409
 * LEGAL_AGREEMENT_VERSION_CONFLICT, and a retire is idempotent. Prior versions are RETAINED.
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

describe('US1 — author + version a legal agreement (MONOTONIC-VERSION)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('authors an agreement + an immutable v1 (the catalog shows the effective version)', async () => {
    const res = await createLegalAgreement(h, org, org.owner.accessToken, {
      key: 'tos.author',
      agreementType: 'TOS',
    });
    expect(res.status).toBe(201);
    expect(res.body['status']).toBe('ACTIVE');
    expect(res.body['agreementType']).toBe('TOS');
    expect(res.body['currentlyEffectiveVersion']).toBe(1);
    const versions = res.body['versions'] as { version: number }[];
    expect(versions).toHaveLength(1);
    expect(versions[0]!.version).toBe(1);
  });

  it('publishes a strictly-greater v2; v1 is RETAINED (additive, never edited)', async () => {
    const created = await createLegalAgreement(h, org, org.owner.accessToken, {
      key: 'tos.v2',
    });
    const id = created.body['id'] as string;
    const res = await publishLegalVersion(h, org, org.owner.accessToken, id, {
      version: 2,
      effectiveFrom: '2026-02-01T00:00:00.000Z',
    });
    expect(res.status).toBe(201);
    const versions = res.body['versions'] as { version: number }[];
    expect(versions.map((v) => v.version)).toEqual([1, 2]); // v1 retained alongside v2
    expect(res.body['currentlyEffectiveVersion']).toBe(2);
  });

  it('INVARIANT: a non-monotonic publish (<= latest) → 409 LEGAL_AGREEMENT_VERSION_CONFLICT', async () => {
    const created = await createLegalAgreement(h, org, org.owner.accessToken, {
      key: 'tos.mono',
    });
    const id = created.body['id'] as string;
    await publishLegalVersion(h, org, org.owner.accessToken, id, {
      version: 2,
      effectiveFrom: '2026-02-01T00:00:00.000Z',
    });
    // Republish v2 (not strictly greater than the existing v2) → conflict.
    const dup = await publishLegalVersion(h, org, org.owner.accessToken, id, {
      version: 2,
      effectiveFrom: '2026-03-01T00:00:00.000Z',
    });
    expect(dup.status).toBe(409);
    expect(dup.body['code']).toBe('LEGAL_AGREEMENT_VERSION_CONFLICT');
    // v1 is also not strictly greater → conflict.
    const lower = await publishLegalVersion(h, org, org.owner.accessToken, id, {
      version: 1,
      effectiveFrom: '2026-03-01T00:00:00.000Z',
    });
    expect(lower.status).toBe(409);
    expect(lower.body['code']).toBe('LEGAL_AGREEMENT_VERSION_CONFLICT');
  });

  it('INVARIANT: the initial version must be 1 → 409 on create with version != 1', async () => {
    const res = await createLegalAgreement(h, org, org.owner.accessToken, {
      key: 'tos.v2init',
      version: 2,
    });
    expect(res.status).toBe(409);
    expect(res.body['code']).toBe('LEGAL_AGREEMENT_VERSION_CONFLICT');
  });

  it('INVARIANT: a duplicate key → 409 LEGAL_AGREEMENT_VERSION_CONFLICT (idempotent guard)', async () => {
    await createLegalAgreement(h, org, org.owner.accessToken, { key: 'tos.dup' });
    const again = await createLegalAgreement(h, org, org.owner.accessToken, {
      key: 'tos.dup',
    });
    expect(again.status).toBe(409);
    expect(again.body['code']).toBe('LEGAL_AGREEMENT_VERSION_CONFLICT');
  });

  it('INVARIANT: retire is idempotent (a re-retire is a no-op); prior versions are retained', async () => {
    const created = await createLegalAgreement(h, org, org.owner.accessToken, {
      key: 'tos.retire',
    });
    const id = created.body['id'] as string;
    const first = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/legal-agreements/${id}/retire`,
      { token: org.owner.accessToken },
    );
    expect(first.status).toBe(200);
    expect(first.body['status']).toBe('RETIRED');
    expect((first.body['versions'] as unknown[]).length).toBe(1); // version retained
    // Re-retire → idempotent no-op, still RETIRED.
    const second = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/legal-agreements/${id}/retire`,
      { token: org.owner.accessToken },
    );
    expect(second.status).toBe(200);
    expect(second.body['status']).toBe('RETIRED');
  });

  it('INVARIANT: there is NO mutating surface over a published version body (additive-only)', async () => {
    const created = await createLegalAgreement(h, org, org.owner.accessToken, {
      key: 'tos.noedit',
    });
    const id = created.body['id'] as string;
    const versionId = (created.body['versions'] as { id: string }[])[0]!.id;
    const patch = await api(
      h,
      'PATCH',
      `/orgs/${org.orgId}/legal-agreements/${id}/versions/${versionId}`,
      { token: org.owner.accessToken, body: { bodyI18nKey: 'tampered' } },
    );
    expect(patch.status).toBe(404); // no PATCH route exists
  });
});
