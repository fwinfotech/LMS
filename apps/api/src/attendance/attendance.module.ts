import { Module } from '@nestjs/common';
import { AdminRetentionModule } from '../admin/admin-retention.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { PRESENCE_SEGMENT_PORT } from '../media/presence-segment.port.js';
import { ATTENDANCE_VERDICT_PORT } from '../templates/attendance-verdict.port.js';
import { AttendanceSegmentRecorder } from './attendance-segment-recorder.service.js';
import { PresenceSegmentAdapter } from './presence-segment.adapter.js';
import { AttendanceDerivationService } from './attendance-derivation.service.js';
import { CompletionRuleReader } from './completion-rule.reader.js';
import { AttendanceService } from './attendance.service.js';
import { AttendanceReportService } from './attendance-report.service.js';
import { AttendanceExportService } from './attendance-export.service.js';
import { AttendanceOverrideService } from './attendance-override.service.js';
import { AttendanceFinalizeService } from './attendance-finalize.service.js';
import { AttendanceSessionService } from './attendance-session.service.js';
import { CertificateService } from './certificate.service.js';
import { CertificateVerifyService } from './certificate-verify.service.js';
import { AttendanceVerdictAdapter } from './attendance-verdict.adapter.js';
import {
  CERTIFICATE_NOTIFICATION_PORT,
  LoggingCertificateNotificationAdapter,
} from './certificate-notification.port.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { CertificateNotificationAdapter } from '../notifications/adapters/certificate-notification.adapter.js';
import { AttendanceAdminController } from './attendance-admin.controller.js';
import { AttendanceController } from './attendance.controller.js';
import { CertificateVerifyController } from './certificate-verify.controller.js';

/**
 * AttendanceModule (feature 013), a 008/011/012 SIBLING module (NOT an extension of any
 * consumer). This feature OWNS attendance/participation/certificates. Reuses — does not
 * redefine — the AuditRecorder (AuditModule, the live 009 hash-chained store), the public
 * token-in-handler pattern (AuthModule/TokenService) for the session/self/public surfaces,
 * and the @OrgScoped/TenantPrismaService + @RequirePermission pattern (RbacModule) for the
 * admin report/override/certificate routes.
 *
 * It FILLS two cross-feature seams it owns:
 *  - 004 PRESENCE_SEGMENT_PORT → the real PresenceSegmentAdapter (MediaModule repoints it
 *    via forwardRef; the adapter reads only the global PRISMA — no hard cycle);
 *  - 011 ATTENDANCE_VERDICT_PORT → the real AttendanceVerdictAdapter (TemplatesModule
 *    repoints it; the adapter reads only PRISMA — no TemplatesModule→AttendanceModule cycle).
 * The 014 retention seam is a safe-default no-op (evidence is never prematurely deleted).
 */
@Module({
  // Feature 014 (T029) — AttendanceModule imports AdminRetentionModule to repoint the
  // ATTENDANCE_RETENTION_PORT binding to the org-backed AttendanceRetentionAdapter (the
  // useExisting/cross-module pattern; the interface is UNCHANGED — the no-row path stays
  // the never-due evidence default, an org DAYS value makes attendance due after it).
  imports: [
    AuthModule,
    RbacModule,
    AuditModule,
    AdminRetentionModule,
    // Feature 016 (T047) — AttendanceModule imports NotificationsModule to bind the NEW
    // CERTIFICATE_NOTIFICATION_PORT to the real CertificateNotificationAdapter. Certificate
    // issuance + finalize are UNCHANGED; only the new delivery seams are wired.
    NotificationsModule,
  ],
  controllers: [
    AttendanceAdminController,
    AttendanceController,
    CertificateVerifyController,
  ],
  providers: [
    // US1 segment ledger + the real 004 presence-segment adapter (repointed by MediaModule).
    AttendanceSegmentRecorder,
    PresenceSegmentAdapter,
    { provide: PRESENCE_SEGMENT_PORT, useExisting: PresenceSegmentAdapter },
    // US1 derivation + US2 completion-rule evaluation engine.
    AttendanceDerivationService,
    CompletionRuleReader,
    AttendanceService,
    // US4 report + audited export.
    AttendanceReportService,
    AttendanceExportService,
    // US3 override.
    AttendanceOverrideService,
    // US8 finalize + the real 011 verdict adapter (repointed by TemplatesModule).
    AttendanceFinalizeService,
    AttendanceVerdictAdapter,
    { provide: ATTENDANCE_VERDICT_PORT, useExisting: AttendanceVerdictAdapter },
    // US5/US6 certificates + public verify.
    CertificateService,
    CertificateVerifyService,
    // The session/self token-in-handler surface.
    AttendanceSessionService,
    // Feature 016 (T047) — CERTIFICATE_NOTIFICATION_PORT bound to the real adapter
    // (provided by the imported NotificationsModule). LoggingCertificateNotificationAdapter
    // stays as the documented no-op default.
    LoggingCertificateNotificationAdapter,
    { provide: CERTIFICATE_NOTIFICATION_PORT, useExisting: CertificateNotificationAdapter },
    // ATTENDANCE_RETENTION_PORT is now bound to the org-backed AttendanceRetentionAdapter
    // exported by AdminRetentionModule (imported above) — feature 014's stub→real replacement
    // (the no-row path stays the never-due evidence default).
  ],
  exports: [
    AttendanceSegmentRecorder,
    PresenceSegmentAdapter,
    PRESENCE_SEGMENT_PORT,
    AttendanceService,
    AttendanceDerivationService,
    AttendanceVerdictAdapter,
    ATTENDANCE_VERDICT_PORT,
  ],
})
export class AttendanceModule {}
