import { Module } from '@nestjs/common';

import { AttendanceModule } from '../attendance/attendance.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { MeetingsModule } from '../meetings/meetings.module';
import { RbacModule } from '../rbac/rbac.module';
import { CohortCompletionService } from './cohort-completion.service';
import { CohortCompletionCertificateService } from './cohort-completion-certificate.service';
import { CohortSessionMinter } from './cohort-session-minter';
import { CoursesAdminController } from './courses-admin.controller';
import { CoursesAdminService } from './courses-admin.service';

/**
 * Feature 037 — CoursesModule, the EDUCATION course/cohort/enrollment/completion module (a 034
 * BookingModule / 013 AttendanceModule SIBLING — a NEW owned module, NOT an extension of either).
 * It owns the org-scoped Course curriculum shell, the Cohort run + its CohortSession links, the
 * capacity-bounded + idempotent Enrollment roster (+ FIFO waitlist), the APPEND-ONLY
 * attendance-DERIVED CohortCompletion, and completion-certificate issuance.
 *
 * It REUSES — does not redefine — the AuditRecorder (AuditModule, the live 009 hash-chained
 * store), the @OrgScoped + @RequirePermission + TenantPrismaService pattern (RbacModule), the
 * AuthModule (TokenService), the EXPORTED singleton JoinLinksService (MeetingsModule) to mint a
 * cohort session's 002 meeting in-tx from the singleton CohortSessionMinter — never the
 * request-scoped MeetingsService (the request-scope trap), and the EXPORTED CertificateService
 * (AttendanceModule) to mint a completion certificate that EXTENDS the 013 Certificate (NO new
 * certificate table) + the attendance derivation read for the completion rule.
 *
 * All imports are ONE-WAY (courses → { rbac, auth, audit, meetings, attendance }); none of those
 * import CoursesModule, so the graph stays acyclic. Registered in app.module.ts after
 * AttendanceModule + MeetingsModule (whose exports it reuses).
 */
@Module({
  imports: [RbacModule, AuthModule, AuditModule, MeetingsModule, AttendanceModule],
  controllers: [CoursesAdminController],
  providers: [
    CoursesAdminService,
    CohortCompletionService,
    CohortCompletionCertificateService,
    CohortSessionMinter,
  ],
  // Feature 039 — InteropModule imports CoursesModule to reuse CoursesAdminService.enroll for the
  // STUDENT_ROSTER import target (the existing enrollment flow, never a raw insert). One-way:
  // interop → courses; courses imports no consumer (no cycle).
  exports: [CoursesAdminService],
})
export class CoursesModule {}
