/**
 * Course completion latch (034) — pure domain.
 *
 * The first time a learner's on-read progress (016) reaches 100% of a course's countable lessons, a
 * durable one-time `CourseCompletion` latch is established and exactly one `CourseCompleted` event is
 * emitted. The latch is permanent: later content changes never un-complete the learner nor re-fire the
 * event (one-time-latch policy — see spec Clarifications). The DB unique index is the final arbiter under
 * concurrency; a lost race is a swallowed P2002, not a second latch.
 */

/** The authoritative completion fact — reflects the presence of the latch row, NOT the live percentage. */
export interface CourseCompletionFact {
  readonly completed: boolean;
  readonly completedAt: string | null; // ISO-8601 UTC, or null when never completed
}

/**
 * The pure latch decision applied after recomputing progress: attempt the latch iff the learner has just
 * reached 100% and is not already latched. `>100` cannot occur (percentage is clamped 0..100 in 016).
 */
export const shouldLatch = (percentage: number, alreadyLatched: boolean): boolean =>
  percentage === 100 && !alreadyLatched;

/** What the application hands the repository to establish the latch (and emit the event in the same tx). */
export interface CourseCompletionLatchInput {
  readonly id: string;
  readonly tenantId: string;
  readonly learnerId: string;
  readonly courseId: string;
  readonly completedAt: Date;
}

/**
 * Persistence port for the latch. `latch` is idempotent on `(tenant, learner, course)` — a duplicate is a
 * no-op that inserts no row and emits no second event. `findFact` powers the read route and the port below.
 */
export interface CourseCompletionRepository {
  latch(input: CourseCompletionLatchInput): Promise<void>;
  findFact(tenantId: string, learnerId: string, courseId: string): Promise<CourseCompletionFact>;
}

/**
 * In-process signal of the durable completion fact, consumed by certificates (020) and gating (012) so
 * they read the latch instead of re-deriving `percentage === 100`.
 */
export interface CourseCompletionPort {
  isCompleted(tenantId: string, learnerId: string, courseId: string): Promise<boolean>;
  completedAt(tenantId: string, learnerId: string, courseId: string): Promise<Date | null>;
}
