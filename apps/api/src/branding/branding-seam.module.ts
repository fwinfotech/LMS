import { Module } from '@nestjs/common';
import { OrgBrandingNotificationAdapter } from './adapters/org-branding-notification.adapter.js';
import { OrgCertificateBrandingAdapter } from './adapters/org-certificate-branding.adapter.js';
import { BrandingResolverService } from './branding-resolver.service.js';

/**
 * Feature 017 — the dependency-light branding-seam leaf. Holds the effective-branding
 * resolver + the two org-backed seam adapters (notification + certificate). It depends
 * ONLY on the global PRISMA + API_ENV (no BillingModule / NotificationsModule /
 * AttendanceModule), so the SEAM-OWNING modules can import it and rebind their own port
 * to the org adapter WITHOUT a cycle:
 *
 *  - NotificationsModule imports this + rebinds NOTIFICATION_BRANDING_PORT → the org
 *    adapter (NotificationsModule is itself imported by BillingModule, so it cannot
 *    import BillingModule — hence the resolver derives the white-label entitlement
 *    inline, a faithful read-only re-derivation of 015, proven equal by a parity test).
 *  - AttendanceModule imports this + rebinds CERTIFICATE_BRANDING_PORT → the org adapter.
 *
 * This is the "seam-owner-rebinds" pattern (tasks.md T048 note): the rebind lives at the
 * consuming module's declaration site so its own injector resolves the org adapter, while
 * the import graph stays acyclic.
 */
@Module({
  providers: [
    BrandingResolverService,
    OrgBrandingNotificationAdapter,
    OrgCertificateBrandingAdapter,
  ],
  exports: [
    BrandingResolverService,
    OrgBrandingNotificationAdapter,
    OrgCertificateBrandingAdapter,
  ],
})
export class BrandingSeamModule {}
