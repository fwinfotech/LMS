import type { OverallGrade } from './overall';
import type { Bucket } from './progress';

/**
 * Gradebook read-models (046). NONE are persisted — every shape is composed read-only from existing
 * tables (`enrollment`, `lesson_completion`, `submission`, `assessment`, `question`, `course`, `lesson`,
 * `accounts`, `user_profile`) on the read replica. The only write the slice performs is the append-only
 * export `AuditRecord`. PII is minimized to `name` + `email` (FR-015, INV-9).
 */

export type EnrollmentStatus = 'active' | 'withdrawn';
export type CellStatus = 'not_attempted' | 'submitted' | 'graded';

/** One enrolled learner in a course (FR-001, FR-013). */
export interface RosterEntry {
  readonly learnerId: string;
  readonly name: string;
  readonly email: string;
  readonly status: EnrollmentStatus;
  readonly enrolledAt: string; // ISO-8601 UTC
  readonly progressPercentage: number; // 0..100
  readonly completed: boolean;
}

/** The intersection of one learner and one published assessment (FR-002). */
export interface GradebookCell {
  readonly assessmentId: string;
  readonly status: CellStatus;
  readonly score: number | null; // null unless graded
  readonly maxScore: number | null; // null unless graded
}

/** A gradebook column: a course's published assessment + its maximum points (SUM of question points). */
export interface AssessmentColumn {
  readonly assessmentId: string;
  readonly title: string;
  readonly maxPoints: number;
}

/** One learner's row in the grid (FR-002, FR-014). */
export interface GradebookRow {
  readonly learnerId: string;
  readonly name: string;
  readonly email: string;
  readonly status: EnrollmentStatus;
  readonly progressPercentage: number; // 0..100 — carried so the CSV export matches the roster figure
  readonly cells: readonly GradebookCell[];
  readonly overall: OverallGrade;
}

/** The assembled learner × assessment matrix for a course (FR-002). */
export interface GradebookGrid {
  readonly courseId: string;
  readonly assessments: readonly AssessmentColumn[];
  readonly rows: readonly GradebookRow[];
}

/** Cohort-progress summary for one course; considers ACTIVE enrollments only (FR-004, INV-8). */
export interface CohortSummary {
  readonly enrolled: number;
  readonly completed: number;
  readonly averageProgress: number; // 0..100
  readonly distribution: Record<Bucket, number>;
  readonly notStarted: number;
  readonly stalled: number;
}

/** A per-assessment cell enriched with the column metadata, for the drill-down view. */
export interface LearnerAssessmentCell extends GradebookCell {
  readonly title: string;
  readonly maxPoints: number;
}

/** One learner's full standing in one course (FR-005). */
export interface LearnerDrilldown {
  readonly learnerId: string;
  readonly name: string;
  readonly email: string;
  readonly progressPercentage: number;
  readonly completedLessons: number;
  readonly totalLessons: number;
  readonly completedLessonIds: readonly string[];
  readonly completed: boolean;
  readonly assessments: readonly LearnerAssessmentCell[];
  readonly overall: OverallGrade;
}

/** Resolved course identity used for ownership assertion (INV-2). */
export interface ResolvedCourse {
  readonly courseId: string;
  readonly ownerId: string;
}

/** Read options shared across roster/grid/export. */
export interface GradebookReadOpts {
  /** Include withdrawn enrollments (FR-013). Default false — active only. */
  readonly includeWithdrawn: boolean;
}

/**
 * Read-only port over the existing tables (046, Art. XII). Every method binds tenant/owner/course/
 * learner/window as parameters (never interpolated, FR-012/INV-4) and runs on the read replica
 * (INV-5). `resolveCourse` returns null for a cross-tenant / soft-deleted / unknown course so the
 * application layer can fail closed to 403.
 */
export interface GradebookReadPort {
  resolveCourse(tenantId: string, courseId: string): Promise<ResolvedCourse | null>;
  roster(tenantId: string, courseId: string, opts: GradebookReadOpts): Promise<RosterEntry[]>;
  grid(tenantId: string, courseId: string, opts: GradebookReadOpts): Promise<GradebookGrid>;
  cohort(tenantId: string, courseId: string, stalledDays: number): Promise<CohortSummary>;
  /** Returns null when the learner has no enrollment in the course (→ 404 in the application layer). */
  learnerDrilldown(
    tenantId: string,
    courseId: string,
    learnerId: string,
  ): Promise<LearnerDrilldown | null>;
}
