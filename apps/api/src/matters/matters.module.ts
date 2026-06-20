import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { CertificationService } from './certification.service.js';
import { CertificationsController } from './certifications.controller.js';
import { ExhibitService } from './exhibit.service.js';
import { ExhibitsController } from './exhibits.controller.js';
import { MatterLegalHoldService } from './matter-legal-hold.service.js';
import { MatterLegalHoldsController } from './matter-legal-holds.controller.js';
import { MattersController } from './matters.controller.js';
import { MattersService } from './matters.service.js';

/**
 * Feature 036 — MatterModule, the tele-law matter/case-management module (a 030 PrivilegeModule /
 * 008 RecordingModule SIBLING). It owns the org-scoped Matter aggregate, the polymorphic links,
 * the gap-free APPEND-ONLY exhibit lifecycle, the §65B APPEND-ONLY recording certification, and
 * the matter-scoped bulk legal-hold.
 *
 * It REUSES — does not redefine — the AuditRecorder (AuditModule, the live 009 hash-chained
 * store), the @OrgScoped + @RequirePermission + TenantPrismaService + the privileged-MFA gate
 * (RbacModule/001), and the 014 LegalHoldsService (AdminModule, the legal-hold seam — imported
 * ONE-WAY for the bulk-place; AdminModule never imports MatterModule, so the dependency is
 * acyclic). It NEVER imports RecordingModule/PrivilegeModule/FilesModule: a linked recording/
 * file/session is read READ-ONLY through TenantPrismaService (the link-target ownership check),
 * never via those modules' behavior — so there is no dependency cycle (the privilege manifest
 * deriver, the recording serve path, etc. are all untouched).
 */
@Module({
  imports: [AuthModule, RbacModule, AuditModule, AdminModule],
  controllers: [
    MattersController,
    ExhibitsController,
    CertificationsController,
    MatterLegalHoldsController,
  ],
  providers: [
    MattersService,
    ExhibitService,
    CertificationService,
    MatterLegalHoldService,
  ],
})
export class MatterModule {}
