import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { AnalyticsService } from './analytics.service.js';
import { AnalyticsExportService } from './analytics-export.service.js';
import { AnalyticsFactWriter } from './analytics-fact.writer.js';
import { AnalyticsRefreshSweeper } from './analytics-refresh.sweeper.js';
import { ComplianceSummaryController } from './compliance-summary.controller.js';
import { ExportController } from './export.controller.js';
import { OrgVerticalResolver } from './org-vertical.resolver.js';
import { PractitionerController } from './practitioner.controller.js';
import { RevenueController } from './revenue.controller.js';
import { UsageController } from './usage.controller.js';
import { VerticalController } from './vertical.controller.js';

/**
 * AnalyticsModule (feature 018), a 009/013 SIBLING (the AdminModule composition pattern). This
 * feature OWNS the derived read-models + the analytics read/export surfaces. It is a PURE
 * read-only consumer of every source signal (002/003/004/008/009/012/013/014/015 — all
 * lower-numbered and already built); it reshapes no source seam and introduces no seam for a
 * higher-numbered feature.
 *
 * Reuses — does not redefine — the live 009 AuditRecorder (AuditModule, for the audited export +
 * default-deny denials), the 001 RBAC stack (@OrgScoped + @RequirePermission + TenantPrismaService
 * via RbacModule) for tenant-scoped reads, and the standing @nestjs/schedule @Cron + FOR UPDATE
 * SKIP LOCKED sweeper pattern for the server-authoritative, idempotent refresh. The refresh job
 * reads source tables via the global PRISMA client (cross-table, like the retention sweepers).
 */
@Module({
  imports: [AuthModule, RbacModule, AuditModule],
  controllers: [
    UsageController,
    PractitionerController,
    RevenueController,
    VerticalController,
    ComplianceSummaryController,
    ExportController,
  ],
  providers: [
    AnalyticsService,
    AnalyticsExportService,
    AnalyticsFactWriter,
    AnalyticsRefreshSweeper,
    OrgVerticalResolver,
  ],
  exports: [AnalyticsService, AnalyticsRefreshSweeper],
})
export class AnalyticsModule {}
