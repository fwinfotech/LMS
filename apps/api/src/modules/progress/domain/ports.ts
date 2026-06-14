export interface CompletionRepository {
  /** Idempotent on (tenant, learner, lesson). Emits LessonCompleted on first record (for 024). */
  record(input: {
    id: string;
    tenantId: string;
    learnerId: string;
    courseId: string;
    lessonId: string;
    occurredAt: Date;
  }): Promise<void>;
  completedLessonIds(tenantId: string, learnerId: string, courseId: string): Promise<string[]>;
}

export interface PublishedLessonLookup {
  isPublishedInCourse(tenantId: string, courseId: string, lessonId: string): Promise<boolean>;
  publishedCount(tenantId: string, courseId: string): Promise<number>;
}
