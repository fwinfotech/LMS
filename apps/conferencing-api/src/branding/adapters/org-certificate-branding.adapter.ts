import { Injectable } from '@nestjs/common';

import type {
  CertificateBranding,
  CertificateBrandingPort,
  CertificateBrandingQuery,
} from '../../attendance/certificate-branding.port.js';
import { BrandingResolverService } from '../branding-resolver.service.js';

/**
 * Feature 017 (T047, R12) — the real certificate-branding adapter that fills 013's
 * CERTIFICATE_BRANDING_PORT seam. Resolves the org name + logo URL for the certificate
 * layout; safe default (org name only, no logo) when no branding is configured.
 * BrandingModule rebinds the port to this via useExisting (T048); 013 still owns
 * issuance/identity/verification.
 */
@Injectable()
export class OrgCertificateBrandingAdapter implements CertificateBrandingPort {
  constructor(private readonly resolver: BrandingResolverService) {}

  async resolve(query: CertificateBrandingQuery): Promise<CertificateBranding> {
    const eff = await this.resolver.resolve(query.organizationId);
    return { organizationName: eff.organizationName, logoUrl: eff.logoUrl };
  }
}
