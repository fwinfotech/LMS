import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { RbacModule } from '../rbac/rbac.module';
import { AdminDefaultsModule } from './admin-defaults.module';
import { AdminRetentionModule } from './admin-retention.module';
import { ComplianceController } from './compliance.controller';
import { ComplianceService } from './compliance.service';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { DiagnosticsController } from './diagnostics.controller';
import { DiagnosticsService } from './diagnostics.service';
import { LegalHoldsController } from './legal-holds.controller';
import { LegalHoldsService } from './legal-holds.service';
import { OrgDefaultsController } from './org-defaults.controller';
import { RetentionController } from './retention.controller';
import { ServiceHealthReader } from './service-health.reader';

/**
 * T014 — AdminModule (feature 014), the owned org-administration module (a 009
 * SIBLING). Composes the owned read/config surfaces — org meeting defaults,
 * per-data-class retention, legal holds, support diagnostics, the dashboard, and the
 * health-score/compliance checklist — over the existing 001/RBAC + 009 audit stack.
 *
 * It REUSES — does not redefine — the AuditRecorder + AuditTimelineService + AuditEnricher
 * + AuditChainService (AuditModule, the live 009 hash-chained store + the SUPPORT
 * redaction), the @OrgScoped + @RequirePermission + TenantPrismaService + the
 * privileged-MFA gate (RbacModule/001), and the public token-in-handler pattern
 * (AuthModule). It imports AdminDefaultsModule (the ORG_DEFAULTS_PORT/OrgDefaultsService
 * seam shared with 011's resolver) and AdminRetentionModule (the RetentionService + the
 * five retention-port adapters shared with the consuming modules).
 */
@Module({
  imports: [AuthModule, RbacModule, AuditModule, AdminDefaultsModule, AdminRetentionModule],
  controllers: [
    OrgDefaultsController,
    RetentionController,
    LegalHoldsController,
    DiagnosticsController,
    DashboardController,
    ComplianceController,
  ],
  providers: [
    ServiceHealthReader,
    LegalHoldsService,
    DiagnosticsService,
    ComplianceService,
    DashboardService,
  ],
  // Feature 036 — export LegalHoldsService so MatterModule can REUSE the 014 legal-hold seam
  // for the matter-scoped bulk-place (one-way: MatterModule imports AdminModule; AdminModule
  // never imports MatterModule — acyclic).
  exports: [LegalHoldsService],
})
export class AdminModule {}
