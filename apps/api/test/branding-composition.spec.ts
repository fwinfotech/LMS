import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CERTIFICATE_BRANDING_PORT } from '../src/attendance/certificate-branding.port.js';
import { EntitlementService } from '../src/billing/entitlement.service.js';
import { OrgBrandingNotificationAdapter } from '../src/branding/adapters/org-branding-notification.adapter.js';
import { OrgCertificateBrandingAdapter } from '../src/branding/adapters/org-certificate-branding.adapter.js';
import { BrandingResolverService } from '../src/branding/branding-resolver.service.js';
import { BrandingService } from '../src/branding/branding.service.js';
import { NOTIFICATION_BRANDING_PORT } from '../src/notifications/ports/notification-branding.port.js';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  dropSubscription,
  putBranding,
  seedWhiteLabelEntitled,
} from './branding-helpers.js';

/**
 * T053 — composition/seam smoke test. Proves the BrandingModule import graph resolves
 * under DI and both seam ports resolve to the org-backed adapters (not the safe
 * defaults). Also proves the resolver's inline white-label entitlement re-derivation
 * agrees with feature-015 EntitlementService (the no-drift parity guarantee).
 */
describe('branding composition + seam wiring', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });
  afterAll(async () => {
    await h.close();
  });

  it('the core branding providers resolve under DI', async () => {
    // BrandingService is request-scoped (injects TenantPrismaService) → resolve().
    expect(await h.app.resolve(BrandingService)).toBeInstanceOf(BrandingService);
    // The resolver is a singleton (dependency-light leaf) → get().
    expect(h.app.get(BrandingResolverService)).toBeInstanceOf(BrandingResolverService);
  });

  it('both seam ports resolve to the org-backed adapters (not the safe defaults)', () => {
    expect(h.app.get(CERTIFICATE_BRANDING_PORT)).toBeInstanceOf(OrgCertificateBrandingAdapter);
    expect(h.app.get(NOTIFICATION_BRANDING_PORT)).toBeInstanceOf(OrgBrandingNotificationAdapter);
  });

  it("the resolver's inline white-label entitlement matches EntitlementService (no drift)", async () => {
    const resolver = h.app.get(BrandingResolverService);
    const entitlements = h.app.get(EntitlementService);

    // Unentitled: both say no.
    await putBranding(h, org.orgId, org.owner.accessToken, { palette: { primary: '#1f5fbf', surface: '#ffffff' } });
    const before = await resolver.resolve(org.orgId);
    expect(before.effectiveWhiteLabel).toBe(false);
    expect(await entitlements.isEntitled(org.orgId, 'branding.whiteLabel')).toBe(false);

    // Entitled: both say yes (and stored whiteLabel becomes effective).
    await seedWhiteLabelEntitled(h, org);
    await putBranding(h, org.orgId, org.owner.accessToken, { whiteLabel: true });
    const after = await resolver.resolve(org.orgId);
    expect(await entitlements.isEntitled(org.orgId, 'branding.whiteLabel')).toBe(true);
    expect(after.effectiveWhiteLabel).toBe(true);

    // Downgrade: entitlement gone → effective false again (base retained).
    await dropSubscription(h, org);
    const downgraded = await resolver.resolve(org.orgId);
    expect(await entitlements.isEntitled(org.orgId, 'branding.whiteLabel')).toBe(false);
    expect(downgraded.effectiveWhiteLabel).toBe(false);
    expect(downgraded.whiteLabel).toBe(true); // intent retained — no data loss
  });
});
