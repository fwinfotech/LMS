import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CERTIFICATE_BRANDING_PORT, type CertificateBrandingPort } from '../src/attendance/certificate-branding.port.js';
import { OrgCertificateBrandingAdapter } from '../src/branding/adapters/org-certificate-branding.adapter.js';
import { OrgBrandingNotificationAdapter } from '../src/branding/adapters/org-branding-notification.adapter.js';
import {
  NOTIFICATION_BRANDING_PORT,
  type NotificationBrandingPort,
} from '../src/notifications/ports/notification-branding.port.js';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  AA_PALETTE,
  putBranding,
  TINY_PNG_BASE64,
  uploadLogo,
} from './branding-helpers.js';

/**
 * T045 [US4] — with branding configured, the certificate presentation carries org name +
 * logo via the bound CERTIFICATE_BRANDING_PORT (US4-AS1) and a notification render carries
 * org logo/colors via the rebound NOTIFICATION_BRANDING_PORT (US4-AS2); with branding
 * absent, both fall back to the safe default — org name only, no logo (US4-AS3).
 */
describe('US4 — branding flows to certificates + notifications via their seams', () => {
  let h: Harness;
  let branded: TestOrg;
  let bare: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    branded = await createOrgWithOwner(h, 'Branded Academy');
    bare = await createOrgWithOwner(h, 'Bare Academy');
    await uploadLogo(h, branded.orgId, branded.owner.accessToken, {
      bytes: TINY_PNG_BASE64,
      contentType: 'image/png',
    });
    await putBranding(h, branded.orgId, branded.owner.accessToken, {
      palette: AA_PALETTE,
      emailBranding: { brandName: 'Branded Academy' },
    });
  });
  afterAll(async () => {
    await h.close();
  });

  it('the bound CERTIFICATE_BRANDING_PORT is the org-backed adapter and supplies name + logo', async () => {
    const port = h.app.get<CertificateBrandingPort>(CERTIFICATE_BRANDING_PORT);
    expect(port).toBeInstanceOf(OrgCertificateBrandingAdapter);
    const result = await port.resolve({ organizationId: branded.orgId });
    expect(result.organizationName).toBe('Branded Academy');
    expect(result.logoUrl).toMatch(/^\/branding\/assets\//);
  });

  it('certificate branding falls back to the safe default (name only, no logo) when absent (US4-AS3)', async () => {
    const port = h.app.get<CertificateBrandingPort>(CERTIFICATE_BRANDING_PORT);
    const result = await port.resolve({ organizationId: bare.orgId });
    expect(result.organizationName).toBe('Bare Academy');
    expect(result.logoUrl).toBeNull();
  });

  it('the rebound NOTIFICATION_BRANDING_PORT is the org adapter and supplies brand fields', async () => {
    const port = h.app.get<NotificationBrandingPort>(NOTIFICATION_BRANDING_PORT);
    expect(port).toBeInstanceOf(OrgBrandingNotificationAdapter);
    const result = await port.resolve({
      organizationId: branded.orgId,
      organizationName: 'Branded Academy',
    });
    expect(result.logoUrl).toMatch(/^\/branding\/assets\//);
    expect(result.primaryColor).toBe('#1f5fbf');
  });

  it('notification branding falls back to org name only when branding absent (US4-AS3)', async () => {
    const port = h.app.get<NotificationBrandingPort>(NOTIFICATION_BRANDING_PORT);
    const result = await port.resolve({
      organizationId: bare.orgId,
      organizationName: 'Bare Academy',
    });
    expect(result.organizationName).toBe('Bare Academy');
    expect(result.logoUrl).toBeUndefined();
  });
});
