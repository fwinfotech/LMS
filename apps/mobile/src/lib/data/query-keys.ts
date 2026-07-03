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
  rating: (courseId: string) => ['course', courseId, 'rating'] as const,
  reviews: (courseId: string) => ['course', courseId, 'reviews'] as const,
  threads: (courseId: string) => ['course', courseId, 'threads'] as const,
  threadPosts: (courseId: string, threadId: string) =>
    ['course', courseId, 'thread', threadId, 'posts'] as const,
  liveSessions: (courseId: string) => ['course', courseId, 'live-sessions'] as const,
  liveSession: (sessionId: string) => ['live-session', sessionId] as const,
  supportTickets: () => ['support-tickets'] as const,
  supportTicket: (ticketId: string) => ['support-ticket', ticketId] as const,
  consents: () => ['consents'] as const,
};
