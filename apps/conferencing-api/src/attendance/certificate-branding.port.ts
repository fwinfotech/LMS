import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';

import { PRISMA } from '../database/database.module.js';

/**
 * Feature 017 (research R12) — the certificate-branding seam. 013 does not today render
 * org name/logo on certificates, so this feature ADDS the port (a port + safe-default
 * adapter mirroring NOTIFICATION_BRANDING_PORT) inside the attendance module's seam set,
 * wires the certificate presentation to read it, and BINDS the real adapter from
 * BrandingModule (useExisting) so the certificate layout carries the org name + logo.
 * 013's certificate identity/issuance/signing/verification stay untouched (FR-011) —
 * only the presentation/branding VALUES are supplied. Safe default = org name only.
 */

export interface CertificateBrandingQuery {
  readonly organizationId: string;
}

export interface CertificateBranding {
  readonly organizationName: string;
  /** The public logo URL (the asset-serve route), or null = no logo (safe default). */
  readonly logoUrl: string | null;
}

export interface CertificateBrandingPort {
  resolve(query: CertificateBrandingQuery): Promise<CertificateBranding>;
}

export const CERTIFICATE_BRANDING_PORT = Symbol('CERTIFICATE_BRANDING_PORT');

/**
 * Safe default (013-owned): org name only, no logo. BrandingModule rebinds this to the
 * OrgCertificateBrandingAdapter via useExisting; this adapter is the fallback when 017
 * is absent and the documented no-branding result.
 */
@Injectable()
export class DefaultCertificateBrandingAdapter implements CertificateBrandingPort {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async resolve(query: CertificateBrandingQuery): Promise<CertificateBranding> {
    const org = await this.prisma.organization.findUnique({
      where: { id: query.organizationId },
      select: { name: true },
    });
    return { organizationName: org?.name ?? '', logoUrl: null };
  }
}
