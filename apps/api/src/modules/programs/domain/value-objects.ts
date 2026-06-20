import { NonMemberPrerequisiteError, PrerequisiteCycleError } from './errors';

/** A cross-course prerequisite edge: `courseId` requires `requiresCourseId` be completed first. */
export interface PrerequisiteEdge {
  readonly courseId: string;
  readonly requiresCourseId: string;
}

/**
 * Whole-number share of the required set completed (FR-010). Clamp/round; a zero required total is 0%
 * (never NaN); never exceeds 100 even immediately after a required course is removed (FR-010/018).
 */
export const programPercentage = (doneRequired: number, totalRequired: number): number => {
  if (totalRequired <= 0) return 0;
  const pct = Math.round((doneRequired / totalRequired) * 100);
  return Math.min(100, Math.max(0, pct));
};

/**
 * Gate decision (FR-008): a member is unlocked iff every one of its prerequisite courses is in the
 * learner's completed set. A member with no prerequisites is unlocked immediately.
 */
export const isUnlocked = (
  memberPrereqs: readonly string[],
  completedCourseIds: ReadonlySet<string>,
): boolean => memberPrereqs.every((p) => completedCourseIds.has(p));

/**
 * Completion decision (FR-017): the program is complete iff every REQUIRED member course is in the
 * learner's completed set. An empty required set is NOT complete (you cannot complete an empty program).
 */
export const isProgramComplete = (
  requiredCourseIds: readonly string[],
  completedCourseIds: ReadonlySet<string>,
): boolean =>
  requiredCourseIds.length > 0 && requiredCourseIds.every((c) => completedCourseIds.has(c));

/**
 * Validate a cross-course prerequisite edge set over the given member courses (FR-004, SC-008):
 *  - every edge endpoint must be a member → else `NonMemberPrerequisiteError` (422);
 *  - the directed edge set (courseId → requiresCourseId) must be acyclic → else `PrerequisiteCycleError`
 *    (409). DFS with a recursion stack detects a back-edge. A self-loop (course requires itself) is a
 *    cycle.
 */
export const assertNoCycle = (
  edges: readonly PrerequisiteEdge[],
  memberCourseIds: ReadonlySet<string>,
): void => {
  for (const e of edges) {
    if (!memberCourseIds.has(e.courseId) || !memberCourseIds.has(e.requiresCourseId)) {
      throw new NonMemberPrerequisiteError(
        'A prerequisite edge references a course that is not a member of the program',
      );
    }
  }

  // adjacency: courseId depends-on requiresCourseId
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    const list = adj.get(e.courseId) ?? [];
    list.push(e.requiresCourseId);
    adj.set(e.courseId, list);
  }

  const WHITE = 0;
  const GRAY = 1;
  const BLACK = 2;
  const color = new Map<string, number>();

  const visit = (node: string): void => {
    color.set(node, GRAY);
    for (const next of adj.get(node) ?? []) {
      const c = color.get(next) ?? WHITE;
      if (c === GRAY) throw new PrerequisiteCycleError(); // back-edge
      if (c === WHITE) visit(next);
    }
    color.set(node, BLACK);
  };

  for (const node of adj.keys()) {
    if ((color.get(node) ?? WHITE) === WHITE) visit(node);
  }
};
