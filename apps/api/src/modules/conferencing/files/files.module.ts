import { Module } from '@nestjs/common';

import { AdminRetentionModule } from '../admin/admin-retention.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { ConsentModule } from '../consent/consent.module';
import { FileConsentGateAdapter } from '../consent/file-consent-gate.adapter';
import { RbacModule } from '../rbac/rbac.module';
import { CONSENT_GATE_PORT, PermissiveConsentGateAdapter } from './consent-gate.port';
import {
  FILE_OBJECT_STORAGE_PORT,
  FilesystemObjectStorageAdapter,
} from './file-object-storage.port';
import { DefaultFilePlanLimitsAdapter } from './file-plan-limits.port';
import { FilesController } from './files.controller';
import { FilesService } from './files.service';
import { FilesAccessAuthorizer } from './files-access.authorizer';
import { FilesAccessController } from './files-access.controller';
import { FilesAccessService } from './files-access.service';
import { FilesAdminController } from './files-admin.controller';
import { FilesAdminService } from './files-admin.service';
import { FilesFileLinkAdapter } from './files-file-link.adapter';
import { FilesGrantsController } from './files-grants.controller';
import { FilesGrantsService } from './files-grants.service';
import { FilesRetentionSweeper } from './files-retention.sweeper';
import { MALWARE_SCAN_PORT, PassThroughMalwareScanAdapter } from './malware-scan.port';

/**
 * FilesModule (feature 010), a 008 SIBLING module (NOT an extension of ChatModule /
 * RecordingModule). Reuses — does not redefine — the AuditRecorder (AuditModule), the
 * public token-in-handler pattern (AuthModule/TokenService), and the
 * @OrgScoped/TenantPrismaService + @RequirePermission('file:read') pattern (RbacModule)
 * for the admin file-library/access-log read. The object store is the
 * filesystem-fallback encrypt-at-rest default; the malware scanner is the pass-through
 * stub; the consent/retention/plan-limits cross-feature seams are bound to safe-default
 * adapters. The retention sweeper is gated by FILE_RETENTION_SWEEP_ENABLED (tests
 * invoke sweepDueFiles() directly). EXPORTS the FilesFileLinkAdapter (+ the authorizer)
 * so ChatModule can repoint its FILE_LINK_PORT binding to the files-owned adapter.
 */
@Module({
  // Feature 012 (T050) — FilesModule imports ConsentModule to repoint the CONSENT_GATE_PORT
  // binding to the consent-owned FileConsentGateAdapter (the FILE_LINK_PORT precedent; the
  // interface + files.service.ts are UNCHANGED). ConsentModule imports no consumer (acyclic).
  // Feature 014 (T029) — FilesModule imports AdminRetentionModule to repoint the
  // FILE_RETENTION_POLICY_PORT binding to the org-backed FileRetentionAdapter (the
  // useExisting/cross-module pattern; the interface + the sweeper are UNCHANGED).
  // Feature 015 (T037) — FilesModule imports BillingModule to repoint the
  // FILE_PLAN_LIMITS_PORT binding to the billing-owned FilePlanLimitsAdapter (the
  // useExisting/cross-module pattern; the FilePlanLimitsPort interface + files.service.ts
  // are UNCHANGED). DefaultFilePlanLimitsAdapter stays as the documented no-plan fallback.
  imports: [
    AuthModule,
    RbacModule,
    AuditModule,
    ConsentModule,
    AdminRetentionModule,
    BillingModule,
  ],
  controllers: [
    FilesController,
    FilesAccessController,
    FilesGrantsController,
    FilesAdminController,
  ],
  providers: [
    FilesService,
    FilesAccessService,
    FilesGrantsService,
    FilesAdminService,
    FilesAccessAuthorizer,
    FilesFileLinkAdapter,
    FilesRetentionSweeper,
    { provide: FILE_OBJECT_STORAGE_PORT, useClass: FilesystemObjectStorageAdapter },
    { provide: MALWARE_SCAN_PORT, useClass: PassThroughMalwareScanAdapter },
    // Feature 012 (T050) — the 010 stub→real replacement: a consent-gated file exchange is
    // now BLOCKED when the required consent is unaccepted (was always ALLOWED). The
    // no-policy path stays ALLOWED. PermissiveConsentGateAdapter is the documented fallback.
    { provide: CONSENT_GATE_PORT, useExisting: FileConsentGateAdapter },
    PermissiveConsentGateAdapter,
    // FILE_RETENTION_POLICY_PORT is now bound to the org-backed FileRetentionAdapter
    // exported by AdminRetentionModule (imported above) — feature 014's stub→real replacement.
    // Feature 015 (T037): FILE_PLAN_LIMITS_PORT is provided by the imported BillingModule
    // (bound to FilePlanLimitsAdapter) — no local binding. DefaultFilePlanLimitsAdapter
    // stays as the documented no-plan fallback the billing adapter delegates to.
    DefaultFilePlanLimitsAdapter,
  ],
  exports: [FilesFileLinkAdapter, FilesAccessAuthorizer],
})
export class FilesModule {}
