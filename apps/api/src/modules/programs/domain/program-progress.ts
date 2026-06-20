import type { ProgramCompetencyRow, ProgramPrerequisiteRow } from './ports';
import type { ProgramMemberSnapshot } from './program';
import { isUnlocked, programPercentage } from './value-objects';

/** The learner's computed standing in a program — composed on read, never persisted (FR-010/011). */
export interface ProgramProgress {
  readonly percentage: number;
  readonly completedRequired: number;
  readonly totalRequired: number;
  readonly nextCourseId: string | null;
  readonly earnedCompetencyIds: string[];
}

/** Map each member course to the list of its prerequisite course ids. */
const prereqsByCourse = (edges: readonly ProgramPrerequisiteRow[]): Map<string, string[]> => {
  const map = new Map<string, string[]>();
  for (const e of edges) {
    const list = map.get(e.courseId) ?? [];
    list.push(e.requiresCourseId);
    map.set(e.courseId, list);
  }
  return map;
};

/**
 * Compose `ProgramProgress` from the current member set + the learner's 034 completion latch set
 * (FR-010/011/018):
 *  - `totalRequired` / `completedRequired` count REQUIRED members only;
 *  - `percentage` is the clamped/rounded required ratio (never > 100, even right after a course is removed);
 *  - `nextCourseId` is the lowest-position member that is unlocked but not yet completed (FR-008);
 *  - `earnedCompetencyIds` are competencies all of whose... no: a competency is earned when ANY mapped
 *    course the learner has completed confers it (FR-011 — "earned by completing a mapped course").
 *    Optional members contribute competencies but never the required count (FR-017).
 */
export const composeProgress = (
  members: readonly ProgramMemberSnapshot[],
  prerequisites: readonly ProgramPrerequisiteRow[],
  competencies: readonly ProgramCompetencyRow[],
  completedCourseIds: ReadonlySet<string>,
): ProgramProgress => {
  const required = members.filter((m) => m.required);
  const totalRequired = required.length;
  const completedRequired = required.filter((m) => completedCourseIds.has(m.courseId)).length;
  const percentage = programPercentage(completedRequired, totalRequired);

  const prereqs = prereqsByCourse(prerequisites);
  const nextCourseId =
    [...members]
      .sort((a, b) => a.position - b.position)
      .find(
        (m) =>
          !completedCourseIds.has(m.courseId) &&
          isUnlocked(prereqs.get(m.courseId) ?? [], completedCourseIds),
      )?.courseId ?? null;

  const earnedCompetencyIds = competencies
    .filter((c) => c.courseIds.some((cid) => completedCourseIds.has(cid)))
    .map((c) => c.id);

  return { percentage, completedRequired, totalRequired, nextCourseId, earnedCompetencyIds };
};

/**
 * The set of member courses currently unlocked for the learner (no unmet prerequisites) — used by the
 * lazy-grant flow (FR-007). A still-gated member is never returned.
 */
export const unlockedMemberCourseIds = (
  members: readonly ProgramMemberSnapshot[],
  prerequisites: readonly ProgramPrerequisiteRow[],
  completedCourseIds: ReadonlySet<string>,
): string[] => {
  const prereqs = prereqsByCourse(prerequisites);
  return members
    .filter((m) => isUnlocked(prereqs.get(m.courseId) ?? [], completedCourseIds))
    .map((m) => m.courseId);
};
