import type { Lesson, LessonSnapshot } from './lesson';

export interface LessonRepository {
  create(lesson: Lesson): Promise<void>;
  save(lesson: Lesson): Promise<void>;
  remove(tenantId: string, id: string, now: Date): Promise<void>; // soft-delete
  findById(tenantId: string, id: string): Promise<Lesson | null>;
  listBySection(tenantId: string, sectionId: string): Promise<LessonSnapshot[]>;
  listByCourse(tenantId: string, courseId: string): Promise<LessonSnapshot[]>;
  /** Persist a new contiguous ordering for a section's lessons in one transaction (FR-003). */
  setPositions(tenantId: string, sectionId: string, orderedIds: readonly string[]): Promise<void>;
}

/** Asset availability (013). Returns the subset of asset keys that are NOT yet deliverable. */
export interface MediaAvailabilityPort {
  unavailable(tenantId: string, assetKeys: readonly string[]): Promise<string[]>;
}

/** Which lessons a learner has completed (016). Used to evaluate prerequisite gating. */
export interface CompletionPort {
  completedLessonIds(tenantId: string, learnerId: string, courseId: string): Promise<Set<string>>;
}
