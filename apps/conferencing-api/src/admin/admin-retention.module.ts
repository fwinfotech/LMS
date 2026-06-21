import { Module } from '@nestjs/common';

import {
  ATTENDANCE_RETENTION_PORT,
  NoPrematureDeletionRetentionAdapter,
} from '../attendance/attendance-retention.port.js';
import { AuditModule } from '../audit/audit.module.js';
import {
  DefaultRetentionPolicyAdapter,
  RETENTION_POLICY_PORT,
} from '../chat/retention-policy.port.js';
import {
  DefaultFileRetentionPolicyAdapter,
  FILE_RETENTION_POLICY_PORT,
} from '../files/file-retention-policy.port.js';
import { RbacModule } from '../rbac/rbac.module.js';
import {
  DefaultRecordingRetentionPolicyAdapter,
  RECORDING_RETENTION_POLICY_PORT,
} from '../recording/recording-retention-policy.port.js';
import { RetentionService } from './retention.service.js';
import { AttendanceRetentionAdapter } from './retention/attendance-retention.adapter.js';
import { ChatRetentionAdapter } from './retention/chat-retention.adapter.js';
import { FileRetentionAdapter } from './retention/file-retention.adapter.js';
import { RecordingRetentionAdapter } from './retention/recording-retention.adapter.js';

/**
 * T014/T028/T029 — the exporter sub-module that provides the REAL org-backed retention
 * adapters (+ each frozen port's default adapter as the documented no-row fallback the
 * org adapter delegates to) and the RetentionService (the value source of truth). It
 * EXPORTS the five port symbols bound to the org adapters so the five consuming modules
 * (chat/recording/files/attendance/audit) import this and rebind via `useExisting` — the
 * proven cross-module pattern; each port INTERFACE and each owning sweeper is UNCHANGED.
 *
 * It imports only RbacModule (TenantPrismaService) + AuditModule (AuditRecorder) — NEVER
 * the consuming modules — so the import graph (consumer → AdminRetention) is acyclic. The
 * full AdminModule imports this so its retention controller shares the SAME RetentionService.
 */
@Module({
  imports: [RbacModule, AuditModule],
  providers: [
    RetentionService,
    // The five real org adapters + their default fallbacks.
    ChatRetentionAdapter,
    DefaultRetentionPolicyAdapter,
    RecordingRetentionAdapter,
    DefaultRecordingRetentionPolicyAdapter,
    FileRetentionAdapter,
    DefaultFileRetentionPolicyAdapter,
    AttendanceRetentionAdapter,
    NoPrematureDeletionRetentionAdapter,
    // Bind each frozen port to the org adapter (the consumers import these symbols). The
    // AUDIT_RETENTION_PORT is bound in AuditModule instead (its adapter needs no
    // AuditRecorder, and binding it there avoids an AdminRetention↔Audit module cycle).
    { provide: RETENTION_POLICY_PORT, useExisting: ChatRetentionAdapter },
    { provide: RECORDING_RETENTION_POLICY_PORT, useExisting: RecordingRetentionAdapter },
    { provide: FILE_RETENTION_POLICY_PORT, useExisting: FileRetentionAdapter },
    { provide: ATTENDANCE_RETENTION_PORT, useExisting: AttendanceRetentionAdapter },
  ],
  exports: [
    RetentionService,
    RETENTION_POLICY_PORT,
    RECORDING_RETENTION_POLICY_PORT,
    FILE_RETENTION_POLICY_PORT,
    ATTENDANCE_RETENTION_PORT,
  ],
})
export class AdminRetentionModule {}
