/**
 * TanStack Query key registry (slice 205). One namespace per learner data domain so invalidation is
 * precise (e.g. invalidate ['course', id, 'progress'] after an offline completion replays).
 */
export const qk = {
  enrollments: () => ['enrollments'] as const,
  course: (courseId: string) => ['course', courseId] as const,
  courseLearn: (courseId: string) => ['course', courseId, 'learn'] as const,
  courseProgress: (courseId: string) => ['course', courseId, 'progress'] as const,
  catalog: (query: string) => ['catalog', query] as const,
  programCredentials: () => ['program-credentials'] as const,
  programProgress: (programId: string) => ['program', programId, 'progress'] as const,
  profile: () => ['profile'] as const,
  preferences: () => ['preferences'] as const,
  sessions: () => ['sessions'] as const,
  locales: () => ['locales'] as const,
  assessments: (courseId: string) => ['course', courseId, 'assessments'] as const,
  assessmentTake: (assessmentId: string) => ['assessment', assessmentId, 'take'] as const,
  submissions: (assessmentId: string) => ['assessment', assessmentId, 'submissions'] as const,
};
