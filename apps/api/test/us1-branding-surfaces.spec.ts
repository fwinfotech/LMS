import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NotificationRenderService } from '../src/notifications/notification-render.service.js';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  AA_PALETTE,
  putBranding,
  resolveJoinBranding,
  seedMeetingJoinToken,
  TINY_PNG_BASE64,
  uploadLogo,
} from './branding-helpers.js';

/**
 * T019 [US1] — the public branded-join resolve returns the org's logo URL + applied
 * tokens (US1-AS2/FR-009); the rebound NOTIFICATION_BRANDING_PORT returns the org brand
 * fields for an email render (US1-AS3/FR-010).
 */
describe('US1 — branding flows to public surfaces', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    await uploadLogo(h, org.orgId, org.owner.accessToken, {
      bytes: TINY_PNG_BASE64,
      contentType: 'image/png',
    });
    await putBranding(h, org.orgId, org.owner.accessToken, {
      palette: AA_PALETTE,
      roomNamePattern: '{{orgName}} — {{meetingTitle}}',
      emailBranding: { brandName: 'Acme Clinic', footerText: 'Confidential' },
    });
  });
  afterAll(async () => {
    await h.close();
  });

  it('public join resolve returns the org logo URL + applied tokens (US1-AS2)', async () => {
    const { token } = await seedMeetingJoinToken(h, org, 'Intake Session');
    const res = await resolveJoinBranding(h, token);
    expect(res.status).toBe(200);
    expect(res.body['logoUrl']).toMatch(/^\/branding\/assets\//);
    const applied = res.body['appliedTheme'] as { tokens: Record<string, string> };
    expect(applied.tokens['primary']).toBe('#1f5fbf');
    expect(res.body['roomNameLabel']).toContain('Intake Session');
    // Data minimization — no org id / version leaked.
    expect(res.body['organizationId']).toBeUndefined();
    expect(res.body['version']).toBeUndefined();
  });

  it('the rebound NOTIFICATION_BRANDING_PORT supplies the org brand fields (US1-AS3)', async () => {
    const render = h.app.get(NotificationRenderService);
    const branding = await render.resolveBranding(org.orgId);
    expect(branding.organizationName).toBe('Acme Clinic');
    expect(branding.logoUrl).toMatch(/^\/branding\/assets\//);
    expect(branding.primaryColor).toBe('#1f5fbf');
    expect(branding.footerText).toBe('Confidential');
  });

  it('an org with no branding gets the safe-default notification shell (org name only)', async () => {
    const bare = await createOrgWithOwner(h, 'Bare Org');
    const render = h.app.get(NotificationRenderService);
    const branding = await render.resolveBranding(bare.orgId);
    expect(branding.organizationName).toBe('Bare Org');
    expect(branding.logoUrl).toBeUndefined();
  });
});
