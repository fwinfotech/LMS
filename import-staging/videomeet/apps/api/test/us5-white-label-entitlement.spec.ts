import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
} from './helpers.js';
import {
  AA_PALETTE,
  dropSubscription,
  getBranding,
  putBranding,
  resolveJoinBranding,
  seedMeetingJoinToken,
  seedWhiteLabelEntitled,
} from './branding-helpers.js';

/**
 * T050 [US5] — an entitled org enables whiteLabel → persisted + branding.white_label.toggled
 * audit + public resolve whiteLabel:true (US5-AS1); a non-entitled org → 403
 * BRANDING_NOT_ENTITLED with the rest of the body still saved (US5-AS2); removing the
 * entitlement → next resolve effectiveWhiteLabel:false with base branding retained
 * (US5-AS3); served on the default domain regardless (US5-AS4/FR-016).
 */
describe('US5 — white-label is entitlement-gated; base branding is not', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(async () => {
    await h.close();
  });

  it('an entitled org enables whiteLabel → persisted + audited + public resolve true (US5-AS1)', async () => {
    const org = await createOrgWithOwner(h);
    await seedWhiteLabelEntitled(h, org);
    const put = await putBranding(h, org.orgId, org.owner.accessToken, {
      palette: AA_PALETTE,
      whiteLabel: true,
    });
    expect(put.status).toBe(200);
    expect(put.body['whiteLabel']).toBe(true);
    expect(put.body['effectiveWhiteLabel']).toBe(true);

    const toggled = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'branding.white_label.toggled',
    });
    expect(toggled.length).toBeGreaterThanOrEqual(1);

    const { token } = await seedMeetingJoinToken(h, org);
    const res = await resolveJoinBranding(h, token);
    expect(res.body['whiteLabel']).toBe(true);
  });

  it('a non-entitled org → 403 BRANDING_NOT_ENTITLED but base branding still saves (US5-AS2)', async () => {
    const org = await createOrgWithOwner(h);
    const put = await putBranding(h, org.orgId, org.owner.accessToken, {
      palette: { primary: '#1d4ed8', surface: '#ffffff' },
      roomNamePattern: '{{orgName}}',
      whiteLabel: true,
    });
    expect(put.status).toBe(403);
    expect(put.body['code']).toBe('BRANDING_NOT_ENTITLED');

    // The base body persisted despite the white-label rejection.
    const get = await getBranding(h, org.orgId, org.owner.accessToken);
    expect(get.body['source']).toBe('ORG');
    expect((get.body['palette'] as Record<string, string>)['primary']).toBe('#1d4ed8');
    expect(get.body['roomNamePattern']).toBe('{{orgName}}');
    expect(get.body['whiteLabel']).toBe(false);
  });

  it('removing the entitlement → next resolve effectiveWhiteLabel:false, base retained (US5-AS3)', async () => {
    const org = await createOrgWithOwner(h);
    await seedWhiteLabelEntitled(h, org);
    await putBranding(h, org.orgId, org.owner.accessToken, {
      palette: AA_PALETTE,
      whiteLabel: true,
    });

    await dropSubscription(h, org);

    const get = await getBranding(h, org.orgId, org.owner.accessToken);
    expect(get.body['whiteLabel']).toBe(true); // intent retained (no data loss)
    expect(get.body['effectiveWhiteLabel']).toBe(false); // no longer honored
    // Base branding retained.
    expect((get.body['palette'] as Record<string, string>)['primary']).toBe('#1f5fbf');

    const { token } = await seedMeetingJoinToken(h, org);
    const res = await resolveJoinBranding(h, token);
    expect(res.body['whiteLabel']).toBe(false);
  });

  it('whiteLabel:false is always accepted (even without entitlement)', async () => {
    const org = await createOrgWithOwner(h);
    const put = await putBranding(h, org.orgId, org.owner.accessToken, {
      palette: AA_PALETTE,
      whiteLabel: false,
    });
    expect(put.status).toBe(200);
    expect(put.body['whiteLabel']).toBe(false);
  });
});
