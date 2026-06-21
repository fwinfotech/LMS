/**
 * Feature 026 — US2 (VERSION-GATED + NO-ACCEPT-WITHOUT-EFFECTIVE-VERSION). An admin accepts
 * the currently-effective version → an append-only acceptance PINNED to that exact version.
 * When a new version becomes effective, a FRESH acceptance is required (the prior acceptance
 * is retained, pinned to the old version). An accept with no currently-effective version → 409.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  acceptLegalAgreement,
  createLegalAgreement,
  publishLegalVersion,
} from './legal-agreement-helpers.js';

describe('US2 — accept a specific agreement version (VERSION-GATED)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('INVARIANT: accepting the currently-effective version → an append-only acceptance pinned to it', async () => {
    const created = await createLegalAgreement(h, org, org.owner.accessToken, {
      key: 'accept.v1',
    });
    const id = created.body['id'] as string;
    const res = await acceptLegalAgreement(h, org, org.owner.accessToken, id, {
      signerName: 'Asha Rao',
      signerTitle: 'General Counsel',
    });
    expect(res.status).toBe(201);
    expect(res.body['agreementId']).toBe(id);
    expect(res.body['version']).toBe(1); // PINNED to the exact effective version
    expect(res.body['acceptedByAccountId']).toBe(org.owner.accountId);
    expect(res.body['signerName']).toBe('Asha Rao');
    expect(res.body['signerTitle']).toBe('General Counsel');
    expect(typeof res.body['acceptedAt']).toBe('string');
  });

  it('INVARIANT: a new effective version requires a FRESH acceptance (prior one retained, pinned to v1)', async () => {
    const created = await createLegalAgreement(h, org, org.owner.accessToken, {
      key: 'accept.fresh',
    });
    const id = created.body['id'] as string;

    // Accept v1.
    const a1 = await acceptLegalAgreement(h, org, org.owner.accessToken, id);
    expect(a1.status).toBe(201);
    expect(a1.body['version']).toBe(1);

    // Publish v2, effective in the past so it becomes the currently-effective version now.
    const pub = await publishLegalVersion(h, org, org.owner.accessToken, id, {
      version: 2,
      effectiveFrom: '2026-01-02T00:00:00.000Z',
    });
    expect(pub.status).toBe(201);
    expect(pub.body['currentlyEffectiveVersion']).toBe(2);

    // A fresh acceptance now pins to v2 (NOT v1 — the old acceptance no longer represents standing).
    const a2 = await acceptLegalAgreement(h, org, org.owner.accessToken, id);
    expect(a2.status).toBe(201);
    expect(a2.body['version']).toBe(2);

    // Both acceptances are RETAINED (append-only): the list shows v2 (newest-first) then v1.
    const list = await acceptancesOf(h, org, id);
    const versions = (list.body['items'] as { version: number }[]).map((i) => i.version);
    expect(versions).toEqual([2, 1]);
  });

  it('INVARIANT: accept with NO currently-effective version → 409 (future-dated v1)', async () => {
    const created = await createLegalAgreement(h, org, org.owner.accessToken, {
      key: 'accept.future',
      effectiveFrom: '2099-01-01T00:00:00.000Z', // future-dated → not yet effective
    });
    const id = created.body['id'] as string;
    const res = await acceptLegalAgreement(h, org, org.owner.accessToken, id);
    expect(res.status).toBe(409);
    expect(res.body['code']).toBe('LEGAL_AGREEMENT_VERSION_CONFLICT');
  });
});

async function acceptancesOf(h: Harness, org: TestOrg, id: string) {
  const { api } = await import('./helpers.js');
  return api(h, 'GET', `/orgs/${org.orgId}/legal-agreements/${id}/acceptances`, {
    token: org.owner.accessToken,
  });
}
