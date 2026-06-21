import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addMember,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  AA_PALETTE,
  getBranding,
  putBranding,
  TINY_PNG_BASE64,
  uploadLogo,
} from './branding-helpers.js';

/**
 * T021 [US1] — authorization: an Auditor GET succeeds but Auditor PUT / logo upload is
 * 403 PERMISSION_DENIED; a non-holder (Participant) is denied (US1-AS5/FR-020).
 */
describe('US1 — branding authorization (Auditor read-only; default-deny)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    await putBranding(h, org.orgId, org.owner.accessToken, { palette: AA_PALETTE });
  });
  afterAll(async () => {
    await h.close();
  });

  it('an Auditor can GET branding', async () => {
    const auditor = await addMember(h, org, 'AUDITOR', { seedMfa: true });
    const res = await getBranding(h, org.orgId, auditor.accessToken);
    expect(res.status).toBe(200);
  });

  it('an Auditor PUT is 403 PERMISSION_DENIED', async () => {
    const auditor = await addMember(h, org, 'AUDITOR', { seedMfa: true });
    const res = await putBranding(h, org.orgId, auditor.accessToken, {
      palette: AA_PALETTE,
    });
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('PERMISSION_DENIED');
  });

  it('an Auditor logo upload is 403 PERMISSION_DENIED', async () => {
    const auditor = await addMember(h, org, 'AUDITOR', { seedMfa: true });
    const res = await uploadLogo(h, org.orgId, auditor.accessToken, {
      bytes: TINY_PNG_BASE64,
      contentType: 'image/png',
    });
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('PERMISSION_DENIED');
  });

  it('a Participant is denied both read and write', async () => {
    const participant = await addMember(h, org, 'PARTICIPANT', { seedMfa: true });
    expect((await getBranding(h, org.orgId, participant.accessToken)).status).toBe(403);
    expect(
      (await putBranding(h, org.orgId, participant.accessToken, { palette: AA_PALETTE }))
        .status,
    ).toBe(403);
  });

  it('an Admin can manage branding (the privileged holder)', async () => {
    const admin = await addMember(h, org, 'ADMIN', { seedMfa: true });
    const res = await putBranding(h, org.orgId, admin.accessToken, { palette: AA_PALETTE });
    expect(res.status).toBe(200);
  });
});
