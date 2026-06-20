import { HttpStatus, Inject, Injectable, Scope } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@repo/database';
import type { AttendanceRecord, Cohort, CohortCompletion } from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { AppException } from '../common/app.exception.js';
import type { RequestActor } from '../common/request-actor.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { CoursesAdminService } from './courses-admin.service.js';
import { CourseEvents } from './courses-events.js';
import {
  evaluateCompletion,
  type CohortCompletionRule,
} from './cohort-completion-rule.evaluator.js';
import { resolveCohortCompletionRule } from './cohort-completion-rule.reader.js';
import { toCohortCompletionDto } from './courses.mappers.js';
import type {
  CohortCompletionDto,
  CohortCompletionListDto,
  FinalizeCompletionsResultDto,
} from './dto/courses.dto.js';

/**
 * Feature 037 (T017) — the REQUEST-scoped completion-derivation plane (US4/FR-004/FR-006). For an
 * OPEN cohort it DERIVES each ENROLLED learner's PASSED|FAILED outcome SERVER-SIDE from REAL 013
 * attendance across the cohort's sessions (a pure rule over effective-PRESENT verdicts — the
 * effective verdict is override ?? derived, the 013 mapper precedent), then UPSERTS an APPEND-ONLY
 * CohortCompletion per (cohort, learner) (idempotent; the no_update/no_delete trigger forbids any
 * mutation). A client can NEVER assert completion (FR-004). Finalizing flips the cohort to
 * COMPLETED + stamps completionFinalizedAt.
 *
 * Tenant + own-scope are enforced by reusing CoursesAdminService.requireCohortForActor (HOST
 * own-scope via Cohort.instructorAccountId). The attendance read uses the RAW global client
 * scoping by organizationId explicitly (the 013 derivation is session-scoped — the documented
 * split). Every finalize is audited PII-free (FR-009).
 */
@Injectable({ scope: Scope.REQUEST })
export class CohortCompletionService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly courses: CoursesAdminService,
    private readonly audit: AuditRecorder,
  ) {}

  /** Finalize completion for every ENROLLED learner in a cohort (US4). Idempotent + append-only. */
  async finalize(
    actor: RequestActor,
    cohortId: string,
  ): Promise<FinalizeCompletionsResultDto> {
    const cohort = await this.courses.requireCohortForActor(actor, cohortId);

    const sessions = await this.tenantPrisma.tenant.cohortSession.findMany({
      where: { cohortId: cohort.id },
      select: { meetingId: true },
    });
    const sessionMeetingIds = sessions.map((s) => s.meetingId);
    const sessionsTotal = sessionMeetingIds.length;

    const course = await this.tenantPrisma.tenant.course.findFirstOrThrow({
      where: { id: cohort.courseId },
    });
    const resolved = resolveCohortCompletionRule({
      cohortRule: cohort.completionRule,
      courseRule: course.completionRule,
    });

    const enrollments = await this.tenantPrisma.tenant.enrollment.findMany({
      where: { cohortId: cohort.id, status: 'ENROLLED' },
      orderBy: { enrolledAt: 'asc' },
    });

    // Effective-PRESENT attendance across the cohort's sessions, by identity key (RAW client,
    // org-scoped). One pass; the effective verdict is override ?? derived (the 013 precedent).
    const presentByIdentity = await this.presentSessionCountByIdentity(
      cohort.organizationId,
      sessionMeetingIds,
    );

    const items: CohortCompletionDto[] = [];
    let passed = 0;
    let failed = 0;

    for (const enrollment of enrollments) {
      const attended = presentByIdentity.get(enrollment.resolvedIdentityKey) ?? 0;
      const completion = await this.upsertCompletion(actor, {
        cohort,
        courseCreditValue: course.creditValue,
        certificateExpiryDays: course.certificateExpiryDays,
        rule: resolved.rule,
        appliedRuleSource: resolved.appliedRuleSource,
        sessionsTotal,
        sessionsAttended: attended,
        resolvedIdentityKey: enrollment.resolvedIdentityKey,
        accountId: enrollment.accountId,
        displayName: enrollment.displayName,
      });
      if (completion.outcome === 'PASSED') passed += 1;
      else failed += 1;
      items.push(toCohortCompletionDto(completion));
    }

    // Seal the run (idempotent: re-finalize re-derives + re-stamps; the completion rows are
    // append-only and reused via the (cohort, identity) unique).
    await this.tenantPrisma.tenant.cohort.update({
      where: { id: cohort.id },
      data: { status: 'COMPLETED', completionFinalizedAt: new Date() },
    });

    return { evaluated: enrollments.length, passed, failed, items };
  }

  async listCompletions(
    actor: RequestActor,
    cohortId: string,
  ): Promise<CohortCompletionListDto> {
    const cohort = await this.courses.requireCohortForActor(actor, cohortId);
    const rows = await this.tenantPrisma.tenant.cohortCompletion.findMany({
      where: { cohortId: cohort.id },
      orderBy: { finalizedAt: 'asc' },
    });
    return { items: rows.map((r) => toCohortCompletionDto(r)) };
  }

  // --- helpers ---------------------------------------------------------------

  /**
   * Upsert the APPEND-ONLY CohortCompletion for one (cohort, learner). Idempotent: an existing
   * row is REUSED (never updated — the no_update trigger forbids it); a re-finalize that derives a
   * different outcome leaves the standing immutable fact (the first finalize is authoritative for
   * the row; revocation lives on the linked certificate). A new row is inserted + audited.
   */
  private async upsertCompletion(
    actor: RequestActor,
    p: {
      cohort: Cohort;
      courseCreditValue: number;
      certificateExpiryDays: number | null;
      rule: CohortCompletionRule;
      appliedRuleSource: string;
      sessionsTotal: number;
      sessionsAttended: number;
      resolvedIdentityKey: string;
      accountId: string | null;
      displayName: string;
    },
  ): Promise<CohortCompletion> {
    const existing = await this.tenantPrisma.tenant.cohortCompletion.findFirst({
      where: { cohortId: p.cohort.id, resolvedIdentityKey: p.resolvedIdentityKey },
    });
    if (existing !== null) return existing; // append-only: the standing fact is authoritative.

    const evaluation = evaluateCompletion(p.sessionsTotal, p.sessionsAttended, p.rule);
    const derivation = {
      sessionsTotal: evaluation.sessionsTotal,
      sessionsAttended: evaluation.sessionsAttended,
      attendancePercent: evaluation.attendancePercent,
      appliedRuleSource: p.appliedRuleSource,
    } satisfies Record<string, unknown>;
    const grade = evaluation.outcome === 'PASSED' ? 'PASS' : null;
    const finalizedAt = new Date();
    const certificateExpiresAt =
      evaluation.outcome === 'PASSED' && p.certificateExpiryDays !== null
        ? new Date(finalizedAt.getTime() + p.certificateExpiryDays * 86_400_000)
        : null;

    return this.prisma.$transaction(async (tx) => {
      let row: CohortCompletion;
      try {
        row = await tx.cohortCompletion.create({
          data: {
            organizationId: p.cohort.organizationId,
            cohortId: p.cohort.id,
            resolvedIdentityKey: p.resolvedIdentityKey,
            accountId: p.accountId,
            displayName: p.displayName,
            outcome: evaluation.outcome,
            derivation,
            creditValue: evaluation.outcome === 'PASSED' ? p.courseCreditValue : 0,
            grade,
            certificateExpiresAt,
            finalizedByAccountId: actor.accountId,
            finalizedAt,
            correlationId: actor.correlationId,
          },
        });
      } catch (error) {
        // A concurrent finalize won the unique (cohort, identity) — reuse it (idempotent, FR-006).
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          const won = await tx.cohortCompletion.findFirst({
            where: { cohortId: p.cohort.id, resolvedIdentityKey: p.resolvedIdentityKey },
          });
          if (won !== null) return won;
        }
        throw error;
      }
      await this.audit.record(
        CourseEvents.completionFinalized({
          organizationId: p.cohort.organizationId,
          actorAccountId: actor.accountId,
          correlationId: actor.correlationId,
          completionId: row.id,
          cohortId: p.cohort.id,
          resolvedIdentityKey: p.resolvedIdentityKey,
          outcome: evaluation.outcome,
          sessionsTotal: evaluation.sessionsTotal,
          sessionsAttended: evaluation.sessionsAttended,
        }),
        tx,
      );
      return row;
    });
  }

  /**
   * Count, per learner identity key, the number of DISTINCT cohort sessions in which the learner
   * was effective-PRESENT (effective verdict = override ?? derived). Reads 013 AttendanceRecord via
   * the RAW global client scoping by org + the cohort's session meetingIds (the 013 derivation
   * split). A meeting may have multiple media sessions; a learner present in any counts the
   * session once.
   */
  private async presentSessionCountByIdentity(
    organizationId: string,
    sessionMeetingIds: string[],
  ): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    if (sessionMeetingIds.length === 0) return counts;

    const records: Pick<
      AttendanceRecord,
      'meetingId' | 'resolvedIdentityKey' | 'derivedVerdict' | 'overrideVerdict'
    >[] = await this.prisma.attendanceRecord.findMany({
      where: { organizationId, meetingId: { in: sessionMeetingIds } },
      select: {
        meetingId: true,
        resolvedIdentityKey: true,
        derivedVerdict: true,
        overrideVerdict: true,
      },
    });

    // Per identity, the set of meetings present in (a meeting counted once even with N sessions).
    const presentMeetingsByIdentity = new Map<string, Set<string>>();
    for (const r of records) {
      const effective = r.overrideVerdict ?? r.derivedVerdict;
      if (effective !== 'PRESENT') continue;
      const set = presentMeetingsByIdentity.get(r.resolvedIdentityKey) ?? new Set<string>();
      set.add(r.meetingId);
      presentMeetingsByIdentity.set(r.resolvedIdentityKey, set);
    }
    for (const [identity, meetings] of presentMeetingsByIdentity) {
      counts.set(identity, meetings.size);
    }
    return counts;
  }

  /** Resolve a learner's completion under tenant + own-scope, else NOT_FOUND. */
  async requireCompletion(
    actor: RequestActor,
    cohortId: string,
    completionId: string,
  ): Promise<{ cohort: Cohort; completion: CohortCompletion }> {
    const cohort = await this.courses.requireCohortForActor(actor, cohortId);
    const completion = await this.tenantPrisma.tenant.cohortCompletion.findFirst({
      where: { id: completionId, cohortId: cohort.id },
    });
    if (completion === null) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'COURSE_NOT_FOUND',
        'Completion not found',
      );
    }
    return { cohort, completion };
  }
}
