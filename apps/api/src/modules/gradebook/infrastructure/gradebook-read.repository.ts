import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import { overall } from '../domain/overall';
import { bucketOf, emptyDistribution, percentage } from '../domain/progress';
import type {
  AssessmentColumn,
  CellStatus,
  CohortSummary,
  EnrollmentStatus,
  GradebookCell,
  GradebookGrid,
  GradebookReadOpts,
  GradebookReadPort,
  GradebookRow,
  LearnerAssessmentCell,
  LearnerDrilldown,
  ResolvedCourse,
  RosterEntry,
} from '../domain/read-models';

/**
 * Read-replica composition of the instructor gradebook (046, Art. IX/VII). Every read runs on
 * `getClient('replica')` (falls back to primary when no replica is configured) so it never contends
 * with the transactional path (INV-5). Every scope input — tenant, course, learner, the inactivity
 * window — is a BOUND parameter (`$n`) with `$queryRawUnsafe`, never interpolated (INV-4). `bigint`
 * counts are cast to `Number`. No write happens here; the only write in the slice is the export audit
 * record in the service.
 */
@Injectable()
export class PrismaGradebookReadRepository implements GradebookReadPort {
  private get ro() {
    return getClient('replica');
  }

  /** Resolve a course by tenant+id (soft-deleted excluded); returns its owner for ownership assertion. */
  async resolveCourse(tenantId: string, courseId: string): Promise<ResolvedCourse | null> {
    const rows = await this.ro.$queryRawUnsafe<Array<{ id: string; owner_id: string }>>(
      `SELECT id, owner_id FROM "course"
        WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
        LIMIT 1`,
      tenantId,
      courseId,
    );
    const row = rows[0];
    return row ? { courseId: row.id, ownerId: row.owner_id } : null;
  }

  /** Roster: in-scope learners with identity, status, enrolled-at, progress %, completion (FR-001). */
  async roster(
    tenantId: string,
    courseId: string,
    opts: GradebookReadOpts,
  ): Promise<RosterEntry[]> {
    const statusFilter = opts.includeWithdrawn ? '' : `AND e.status = 'active'`;
    const rows = await this.ro.$queryRawUnsafe<
      Array<{
        learner_id: string;
        name: string | null;
        email: string | null;
        status: string;
        enrolled_at: Date;
        completed_lessons: bigint;
        total_lessons: bigint;
        completed: boolean;
      }>
    >(
      `WITH total AS (
         SELECT COUNT(*)::bigint AS n FROM "lesson"
          WHERE tenant_id = $1 AND course_id = $2 AND deleted_at IS NULL AND published = true
       )
       SELECT e.learner_id,
              up.display_name AS name,
              a.email,
              e.status,
              e.enrolled_at,
              COUNT(DISTINCT lc.lesson_id)::bigint AS completed_lessons,
              (SELECT n FROM total) AS total_lessons,
              (cc.id IS NOT NULL) AS completed
         FROM "enrollment" e
         LEFT JOIN "accounts" a ON a.id = e.learner_id AND a.tenant_id = e.tenant_id
         LEFT JOIN "user_profile" up ON up.account_id = e.learner_id AND up.tenant_id = e.tenant_id
         LEFT JOIN "lesson" l ON l.course_id = e.course_id AND l.tenant_id = e.tenant_id
              AND l.deleted_at IS NULL AND l.published = true
         LEFT JOIN "lesson_completion" lc ON lc.lesson_id = l.id AND lc.learner_id = e.learner_id
              AND lc.tenant_id = e.tenant_id
         LEFT JOIN "course_completion" cc ON cc.course_id = e.course_id AND cc.learner_id = e.learner_id
              AND cc.tenant_id = e.tenant_id
        WHERE e.tenant_id = $1 AND e.course_id = $2 ${statusFilter}
        GROUP BY e.learner_id, up.display_name, a.email, e.status, e.enrolled_at, cc.id
        ORDER BY up.display_name NULLS LAST, e.learner_id`,
      tenantId,
      courseId,
    );

    return rows.map((r) => {
      const completedLessons = Number(r.completed_lessons);
      const totalLessons = Number(r.total_lessons);
      const pct = percentage(completedLessons, totalLessons);
      return {
        learnerId: r.learner_id,
        name: r.name ?? '',
        email: r.email ?? '',
        status: normalizeStatus(r.status),
        enrolledAt: r.enrolled_at.toISOString(),
        progressPercentage: pct,
        // Completion reads the authoritative single signal (034 course_completion latch OR 016 100%),
        // never a separately re-derived rule (FR-010/INV-6).
        completed: r.completed || pct === 100,
      };
    });
  }

  /** Gradebook grid: published-assessment columns × in-scope learners with latest-attempt cells (FR-002). */
  async grid(tenantId: string, courseId: string, opts: GradebookReadOpts): Promise<GradebookGrid> {
    const assessments = await this.publishedAssessments(tenantId, courseId);
    const roster = await this.roster(tenantId, courseId, opts);

    // Latest-attempt submission per (learner, assessment) for this course's published assessments.
    const subs = await this.ro.$queryRawUnsafe<
      Array<{
        learner_id: string;
        assessment_id: string;
        status: string;
        score: number | null;
        max_score: number | null;
      }>
    >(
      `SELECT s.learner_id, s.assessment_id, s.status, s.score, s.max_score
         FROM "submission" s
         JOIN (
           SELECT learner_id, assessment_id, MAX(attempt_number) AS attempt
             FROM "submission"
            WHERE tenant_id = $1 AND course_id = $2
            GROUP BY learner_id, assessment_id
         ) latest
           ON latest.learner_id = s.learner_id
          AND latest.assessment_id = s.assessment_id
          AND latest.attempt = s.attempt_number
        WHERE s.tenant_id = $1 AND s.course_id = $2`,
      tenantId,
      courseId,
    );

    const subByKey = new Map(subs.map((s) => [`${s.learner_id}:${s.assessment_id}`, s]));

    const rows: GradebookRow[] = roster.map((entry) => {
      const cells: GradebookCell[] = assessments.map((a) =>
        cellFor(subByKey.get(`${entry.learnerId}:${a.assessmentId}`), a.assessmentId),
      );
      const gradedPairs = cells
        .filter((c) => c.status === 'graded' && c.score !== null && c.maxScore !== null)
        .map((c) => ({ score: c.score as number, max: c.maxScore as number }));
      const provisional = assessments.length > 0 && gradedPairs.length < assessments.length;
      return {
        learnerId: entry.learnerId,
        name: entry.name,
        email: entry.email,
        status: entry.status,
        progressPercentage: entry.progressPercentage,
        cells,
        overall: overall(gradedPairs, provisional),
      };
    });

    return { courseId, assessments, rows };
  }

  /** Cohort summary: active-only enrolled/completed/average/distribution + not-started + stalled (FR-004). */
  async cohort(tenantId: string, courseId: string, stalledDays: number): Promise<CohortSummary> {
    const rows = await this.ro.$queryRawUnsafe<
      Array<{
        learner_id: string;
        completed_lessons: bigint;
        total_lessons: bigint;
        completed: boolean;
        last_activity: Date | null;
      }>
    >(
      `WITH total AS (
         SELECT COUNT(*)::bigint AS n FROM "lesson"
          WHERE tenant_id = $1 AND course_id = $2 AND deleted_at IS NULL AND published = true
       )
       SELECT e.learner_id,
              COUNT(DISTINCT lc.lesson_id)::bigint AS completed_lessons,
              (SELECT n FROM total) AS total_lessons,
              (cc.id IS NOT NULL) AS completed,
              MAX(lc.completed_at) AS last_activity
         FROM "enrollment" e
         LEFT JOIN "lesson" l ON l.course_id = e.course_id AND l.tenant_id = e.tenant_id
              AND l.deleted_at IS NULL AND l.published = true
         LEFT JOIN "lesson_completion" lc ON lc.lesson_id = l.id AND lc.learner_id = e.learner_id
              AND lc.tenant_id = e.tenant_id
         LEFT JOIN "course_completion" cc ON cc.course_id = e.course_id AND cc.learner_id = e.learner_id
              AND cc.tenant_id = e.tenant_id
        WHERE e.tenant_id = $1 AND e.course_id = $2 AND e.status = 'active'
        GROUP BY e.learner_id, cc.id`,
      tenantId,
      courseId,
    );

    const distribution = emptyDistribution();
    const staleThresholdMs = Date.now() - stalledDays * 24 * 60 * 60 * 1000;
    let completed = 0;
    let notStarted = 0;
    let stalled = 0;
    let progressSum = 0;

    for (const r of rows) {
      const completedLessons = Number(r.completed_lessons);
      const totalLessons = Number(r.total_lessons);
      const pct = percentage(completedLessons, totalLessons);
      const isComplete = r.completed || pct === 100;
      progressSum += pct;
      distribution[bucketOf(pct)] += 1;
      if (isComplete) completed += 1;
      if (pct === 0) notStarted += 1;
      if (!isComplete) {
        const lastActivityMs = r.last_activity ? r.last_activity.getTime() : -Infinity;
        if (lastActivityMs < staleThresholdMs) stalled += 1;
      }
    }

    const enrolled = rows.length;
    return {
      enrolled,
      completed,
      averageProgress: enrolled === 0 ? 0 : Math.round(progressSum / enrolled),
      distribution,
      notStarted,
      stalled,
    };
  }

  /** Drill-down: one learner's progress, completed-lesson set, per-assessment cells, overall (FR-005). */
  async learnerDrilldown(
    tenantId: string,
    courseId: string,
    learnerId: string,
  ): Promise<LearnerDrilldown | null> {
    const enrollment = await this.ro.$queryRawUnsafe<
      Array<{ name: string | null; email: string | null }>
    >(
      `SELECT up.display_name AS name, a.email
         FROM "enrollment" e
         LEFT JOIN "accounts" a ON a.id = e.learner_id AND a.tenant_id = e.tenant_id
         LEFT JOIN "user_profile" up ON up.account_id = e.learner_id AND up.tenant_id = e.tenant_id
        WHERE e.tenant_id = $1 AND e.course_id = $2 AND e.learner_id = $3
        LIMIT 1`,
      tenantId,
      courseId,
      learnerId,
    );
    const who = enrollment[0];
    if (!who) return null;

    const lessons = await this.ro.$queryRawUnsafe<
      Array<{ total: bigint; completed: bigint; completed_ids: string[] | null }>
    >(
      `SELECT
          (SELECT COUNT(*)::bigint FROM "lesson"
             WHERE tenant_id = $1 AND course_id = $2 AND deleted_at IS NULL AND published = true) AS total,
          (SELECT COUNT(DISTINCT lc.lesson_id)::bigint
             FROM "lesson_completion" lc
             JOIN "lesson" l ON l.id = lc.lesson_id
            WHERE lc.tenant_id = $1 AND lc.learner_id = $3 AND l.course_id = $2
              AND l.deleted_at IS NULL AND l.published = true) AS completed,
          (SELECT COALESCE(ARRAY_AGG(lc.lesson_id), '{}')
             FROM "lesson_completion" lc
             JOIN "lesson" l ON l.id = lc.lesson_id
            WHERE lc.tenant_id = $1 AND lc.learner_id = $3 AND l.course_id = $2
              AND l.deleted_at IS NULL AND l.published = true) AS completed_ids`,
      tenantId,
      courseId,
      learnerId,
    );
    const lessonRow = lessons[0];
    const totalLessons = lessonRow ? Number(lessonRow.total) : 0;
    const completedLessons = lessonRow ? Number(lessonRow.completed) : 0;
    const completedLessonIds = lessonRow?.completed_ids ?? [];
    const pct = percentage(completedLessons, totalLessons);

    // Completion reads the single authoritative signal (034 course_completion latch OR 016 100%),
    // never a separately re-derived rule (FR-010/INV-6).
    const latch = await this.ro.$queryRawUnsafe<Array<{ exists: boolean }>>(
      `SELECT EXISTS(
         SELECT 1 FROM "course_completion"
          WHERE tenant_id = $1 AND course_id = $2 AND learner_id = $3
       ) AS exists`,
      tenantId,
      courseId,
      learnerId,
    );
    const completed = (latch[0]?.exists ?? false) || pct === 100;

    const assessments = await this.publishedAssessments(tenantId, courseId);
    const subs = await this.ro.$queryRawUnsafe<
      Array<{
        assessment_id: string;
        status: string;
        score: number | null;
        max_score: number | null;
      }>
    >(
      `SELECT s.assessment_id, s.status, s.score, s.max_score
         FROM "submission" s
         JOIN (
           SELECT assessment_id, MAX(attempt_number) AS attempt
             FROM "submission"
            WHERE tenant_id = $1 AND course_id = $2 AND learner_id = $3
            GROUP BY assessment_id
         ) latest
           ON latest.assessment_id = s.assessment_id AND latest.attempt = s.attempt_number
        WHERE s.tenant_id = $1 AND s.course_id = $2 AND s.learner_id = $3`,
      tenantId,
      courseId,
      learnerId,
    );
    const subByAssessment = new Map(subs.map((s) => [s.assessment_id, s]));

    const cells: LearnerAssessmentCell[] = assessments.map((a) => ({
      ...cellFor(subByAssessment.get(a.assessmentId), a.assessmentId),
      title: a.title,
      maxPoints: a.maxPoints,
    }));
    const gradedPairs = cells
      .filter((c) => c.status === 'graded' && c.score !== null && c.maxScore !== null)
      .map((c) => ({ score: c.score as number, max: c.maxScore as number }));
    const provisional = assessments.length > 0 && gradedPairs.length < assessments.length;

    return {
      learnerId,
      name: who.name ?? '',
      email: who.email ?? '',
      progressPercentage: pct,
      completedLessons,
      totalLessons,
      completedLessonIds,
      completed,
      assessments: cells,
      overall: overall(gradedPairs, provisional),
    };
  }

  /** A course's CURRENTLY published assessments as columns with `maxPoints = SUM(question.points)` (D4). */
  private async publishedAssessments(
    tenantId: string,
    courseId: string,
  ): Promise<AssessmentColumn[]> {
    const rows = await this.ro.$queryRawUnsafe<
      Array<{ id: string; title: string; max_points: bigint | null }>
    >(
      `SELECT ass.id, ass.title, COALESCE(SUM(q.points), 0)::bigint AS max_points
         FROM "assessment" ass
         LEFT JOIN "question" q ON q.assessment_id = ass.id AND q.tenant_id = ass.tenant_id
        WHERE ass.tenant_id = $1 AND ass.course_id = $2 AND ass.published = true
          AND ass.deleted_at IS NULL
        GROUP BY ass.id, ass.title, ass.created_at
        ORDER BY ass.created_at, ass.id`,
      tenantId,
      courseId,
    );
    return rows.map((r) => ({
      assessmentId: r.id,
      title: r.title,
      maxPoints: r.max_points === null ? 0 : Number(r.max_points),
    }));
  }
}

/** Map a stored enrollment status to the read-model union (anything not 'withdrawn' is 'active'). */
const normalizeStatus = (raw: string): EnrollmentStatus =>
  raw === 'withdrawn' ? 'withdrawn' : 'active';

/** Build a cell from the learner's latest submission for an assessment (FR-002, D4). */
const cellFor = (
  sub: { status: string; score: number | null; max_score: number | null } | undefined,
  assessmentId: string,
): GradebookCell => {
  if (!sub) return { assessmentId, status: 'not_attempted', score: null, maxScore: null };
  const status: CellStatus = sub.status === 'graded' ? 'graded' : 'submitted';
  if (status === 'graded') {
    return { assessmentId, status, score: sub.score, maxScore: sub.max_score };
  }
  return { assessmentId, status, score: null, maxScore: null };
};
