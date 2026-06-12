import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import {
  CONSENT_GATE_PORT,
  PermissiveConsentGateAdapter,
} from './consent-gate.port.js';
import {
  FILE_OBJECT_STORAGE_PORT,
  FilesystemObjectStorageAdapter,
} from './file-object-storage.port.js';
import {
  FILE_PLAN_LIMITS_PORT,
  DefaultFilePlanLimitsAdapter,
} from './file-plan-limits.port.js';
import {
  FILE_RETENTION_POLICY_PORT,
  DefaultFileRetentionPolicyAdapter,
} from './file-retention-policy.port.js';
import {
  MALWARE_SCAN_PORT,
  PassThroughMalwareScanAdapter,
} from './malware-scan.port.js';
import { FilesAccessAuthorizer } from './files-access.authorizer.js';
import { FilesAccessController } from './files-access.controller.js';
import { FilesAccessService } from './files-access.service.js';
import { FilesAdminController } from './files-admin.controller.js';
import { FilesAdminService } from './files-admin.service.js';
import { FilesController } from './files.controller.js';
import { FilesFileLinkAdapter } from './files-file-link.adapter.js';
import { FilesGrantsController } from './files-grants.controller.js';
import { FilesGrantsService } from './files-grants.service.js';
import { FilesRetentionSweeper } from './files-retention.sweeper.js';
import { FilesService } from './files.service.js';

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
  imports: [AuthModule, RbacModule, AuditModule],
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
    { provide: CONSENT_GATE_PORT, useClass: PermissiveConsentGateAdapter },
    { provide: FILE_RETENTION_POLICY_PORT, useClass: DefaultFileRetentionPolicyAdapter },
    { provide: FILE_PLAN_LIMITS_PORT, useClass: DefaultFilePlanLimitsAdapter },
  ],
  exports: [FilesFileLinkAdapter, FilesAccessAuthorizer],
})
export class FilesModule {}
