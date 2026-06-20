import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecord, AuditRecordPort, Clock } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK } from '../../../common/tokens';
import { toCsv } from '../../analytics/domain/csv';
import { PolicyService, type Principal } from '../../auth/application/policy.service';
import { atLeast } from '../../auth/domain/role';
import { GradebookForbiddenError, LearnerNotInCourseError } from '../domain/errors';
import type {
  CohortSummary,
  GradebookGrid,
  GradebookReadOpts,
  GradebookReadPort,
  LearnerDrilldown,
  RosterEntry,
} from '../domain/read-models';
import { clampStalledDays, GRADEBOOK_READ_PORT } from '../gradebook.tokens';

/**
 * Instructor gradebook & cohort dashboard application service (046, Art. IV/V/IX/X).
 *
 * Every method is authorization-first (Art. V, D3): it asserts the actor is at least an instructor
 * (a learner is refused, INV-3) and then resolves the course and asserts ownership — an instructor may
 * reach only courses where `owner_id === accountId`; an org-admin+ may reach any course IN THEIR OWN
 * ORG; a non-owned / cross-tenant / soft-deleted course is refused with `GradebookForbiddenError` (403,
 * INV-2). Only after the gate passes does it read data, all on the read replica (INV-5) with
 * tenant/owner/course/learner/window bound as parameters (INV-4). The export additionally writes one
 * append-only `gradebook.exported` `AuditRecord` (FR-015, INV-9) and minimizes PII to name+email.
 */
@Injectable()
export class GradebookService {
  constructor(
    @Inject(GRADEBOOK_READ_PORT) private readonly reads: GradebookReadPort,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly policy: PolicyService,
    private readonly stalledDays: number,
  ) {}

  async roster(
    actor: Principal,
    courseId: string,
    opts: GradebookReadOpts,
  ): Promise<RosterEntry[]> {
    await this.assertCourseAccess(actor, courseId);
    return this.reads.roster(actor.tenantId, courseId, opts);
  }

  async grid(actor: Principal, courseId: string, opts: GradebookReadOpts): Promise<GradebookGrid> {
    await this.assertCourseAccess(actor, courseId);
    return this.reads.grid(actor.tenantId, courseId, opts);
  }

  async cohort(actor: Principal, courseId: string): Promise<CohortSummary> {
    await this.assertCourseAccess(actor, courseId);
    return this.reads.cohort(actor.tenantId, courseId, clampStalledDays(this.stalledDays));
  }

  async learnerDrilldown(
    actor: Principal,
    courseId: string,
    learnerId: string,
  ): Promise<LearnerDrilldown> {
    await this.assertCourseAccess(actor, courseId);
    const drilldown = await this.reads.learnerDrilldown(actor.tenantId, courseId, learnerId);
    if (!drilldown) throw new LearnerNotInCourseError();
    return drilldown;
  }

  /**
   * The gradebook as a CSV whose rows match the grid for the same course/scope/withdrawn-filter
   * (FR-009, SC-006). Reuses the same `grid` read (no second SQL shape), carries name+email only
   * (INV-9), and writes one append-only `gradebook.exported` audit record (FR-015).
   */
  async exportCsv(actor: Principal, courseId: string, opts: GradebookReadOpts): Promise<string> {
    await this.assertCourseAccess(actor, courseId);
    const grid = await this.reads.grid(actor.tenantId, courseId, opts);

    const columns = [
      'learnerId',
      'name',
      'email',
      'status',
      'progressPercentage',
      ...grid.assessments.map((a) => a.title),
      'overallEarned',
      'overallOutOf',
      'overallPercentage',
      'provisional',
    ] as const;

    const cellByAssessment = (row: GradebookGrid['rows'][number]) =>
      new Map(row.cells.map((c) => [c.assessmentId, c]));

    const rows = grid.rows.map((row) => {
      const byAssessment = cellByAssessment(row);
      const flat: Record<string, string | number> = {
        learnerId: row.learnerId,
        name: row.name,
        email: row.email,
        status: row.status,
        progressPercentage: row.progressPercentage,
        overallEarned: row.overall.earned,
        overallOutOf: row.overall.outOf,
        overallPercentage: row.overall.percentage,
        provisional: row.overall.provisional ? 'true' : 'false',
      };
      for (const a of grid.assessments) {
        const cell = byAssessment.get(a.assessmentId);
        flat[a.title] =
          cell && cell.status === 'graded' && cell.score !== null && cell.maxScore !== null
            ? `${cell.score}/${cell.maxScore}`
            : (cell?.status ?? 'not_attempted');
      }
      return flat;
    });

    await this.audit.record({
      action: 'gradebook.exported',
      actorId: actor.accountId,
      tenantId: actor.tenantId,
      resource: 'course',
      resourceId: courseId,
      metadata: { courseId, rowCount: rows.length, includeWithdrawn: opts.includeWithdrawn },
      occurredAt: this.clock.now(),
    } satisfies AuditRecord);

    return toCsv([...columns], rows);
  }

  /**
   * The single authorization gate (INV-2/INV-3). Role-gates to instructor+ then resolves+asserts
   * course ownership in the application layer — never the controller. Returns nothing; throws 403 on
   * refusal. A cross-tenant course resolves to null (the tenant filter found nothing) → 403, not 404,
   * so existence is not leaked.
   */
  private async assertCourseAccess(actor: Principal, courseId: string): Promise<void> {
    if (!atLeast(actor.role, 'instructor')) throw new GradebookForbiddenError();
    const course = await this.reads.resolveCourse(actor.tenantId, courseId);
    if (!course) throw new GradebookForbiddenError();
    if (
      !this.policy.canManageResource(actor, { tenantId: actor.tenantId, ownerId: course.ownerId })
    ) {
      throw new GradebookForbiddenError();
    }
  }
}
