import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { LegalAgreementAdminController } from './legal-agreement-admin.controller.js';
import { LegalAgreementAdminService } from './legal-agreement-admin.service.js';
import { LegalAgreementsPublicController } from './legal-agreements-public.controller.js';

/**
 * LegalAgreementsModule (feature 026) — a ConsentModule SIBLING that OWNS org-level
 * versioned legal agreements + the public Trust Center. It mirrors the consent versioning +
 * append-only pattern 1:1 and is DISTINCT from feature-001 `TermsAcceptance` (per-account
 * signup terms) + feature-012 per-meeting consent.
 *
 * Imports ONLY AuthModule / RbacModule / AuditModule (all leaf/global) — it extends no
 * consumer and is consumed by none, so there is no dependency cycle. The admin plane uses the
 * @OrgScoped + TenantPrismaService + @RequirePermission pattern (RbacModule) and the unchanged
 * 009 AuditRecorder (AuditModule); the @Public Trust-Center controller uses the raw global
 * PrismaClient scoped by the path orgId (the branding-public precedent — a public route has no
 * actor/membership, so it must NOT touch the request-scoped tenant client).
 */
@Module({
  imports: [AuthModule, RbacModule, AuditModule],
  controllers: [LegalAgreementAdminController, LegalAgreementsPublicController],
  providers: [LegalAgreementAdminService],
})
export class LegalAgreementsModule {}
