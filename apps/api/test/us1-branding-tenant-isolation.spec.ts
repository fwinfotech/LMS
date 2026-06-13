import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  AA_PALETTE,
  getBranding,
  putBranding,
  resolveJoinBranding,
  seedMeetingJoinToken,
  TINY_PNG_BASE64,
  uploadLogo,
} from './branding-helpers.js';

/**
 * T020 [US1] — tenant isolation: org A's asset/join token never returns org B's
 * branding; a foreign org id on the admin route is 404; org B's surfaces show only B's
 * branding (US1-AS4/FR-019/SC-004).
 */
describe('US1 — branding tenant isolation', () => {
  let h: Harness;
  let orgA: TestOrg;
  let orgB: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    orgA = await createOrgWithOwner(h, 'Clinic A');
    orgB = await createOrgWithOwner(h, 'Firm B');
    await uploadLogo(h, orgA.orgId, orgA.owner.accessToken, {
      bytes: TINY_PNG_BASE64,
      contentType: 'image/png',
    });
    await putBranding(h, orgA.orgId, orgA.owner.accessToken, { palette: AA_PALETTE });
  });
  afterAll(async () => {
    await h.close();
  });

  it("A's owner cannot read B's branding via a foreign org id (404)", async () => {
    const res = await getBranding(h, orgB.orgId, orgA.owner.accessToken);
    expect(res.status).toBe(404);
  });

  it("A's owner cannot write B's branding via a foreign org id (404)", async () => {
    const res = await putBranding(h, orgB.orgId, orgA.owner.accessToken, {
      palette: AA_PALETTE,
    });
    expect(res.status).toBe(404);
  });

  it("B's join token resolves only B's branding (the safe default — never A's logo)", async () => {
    const { token } = await seedMeetingJoinToken(h, orgB);
    const res = await resolveJoinBranding(h, token);
    expect(res.status).toBe(200);
    expect(res.body['organizationName']).toBe('Firm B');
    expect(res.body['logoUrl']).toBeNull();
  });

  it("A's join token resolves A's branding (its own logo)", async () => {
    const { token } = await seedMeetingJoinToken(h, orgA);
    const res = await resolveJoinBranding(h, token);
    expect(res.status).toBe(200);
    expect(res.body['organizationName']).toBe('Clinic A');
    expect(res.body['logoUrl']).toMatch(/^\/branding\/assets\//);
  });
});
