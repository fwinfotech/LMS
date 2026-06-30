/**
 * Learner data view models (slice 205). The OpenAPI contract does not type response bodies, so these
 * mirror the API service DTOs (apps/api enrollments/lessons/progress) and the mappers parse the
 * `{ data, meta }` envelope defensively into these stable shapes for the UI.
 */
export interface EnrollmentSummary {
  id: string;
  courseId: string;
  status: string;
  enrolledAt: string;
}

export type LessonReason = 'available' | 'locked' | 'not_released';

export interface LessonBlock {
  id: string;
  kind: string;
  text: string | null;
  assetKey: string | null;
  url: string | null;
  position: number;
}

export interface CurriculumLesson {
  id: string;
  position: number;
  title: string;
  durationMinutes: number | null;
  available: boolean;
  reason: LessonReason;
  blocks: LessonBlock[];
}

export interface CurriculumSection {
  sectionId: string;
  title: string;
  position: number;
  lessons: CurriculumLesson[];
}

export interface CourseCurriculum {
  courseId: string;
  sections: CurriculumSection[];
}

export interface CourseProgressView {
  completed: number;
  total: number;
  percentage: number;
  completedLessonIds: string[];
}

export interface CourseSummary {
  id: string;
  title: string;
  description: string;
  /** 'free' | 'paid'. */
  accessRequirement: string;
  lifecycleState: string;
}

export interface CatalogCourse {
  id: string;
  slug: string;
  title: string;
  description: string;
  level: string | null;
  ratingAvg: number | null;
  ratingCount: number;
}

export interface CatalogPage {
  items: CatalogCourse[];
  total: number;
  page: number;
  limit: number;
}

export interface ProgramCredential {
  id: string;
  programId: string;
  serial: string;
  issuedAt: string;
}

export interface ProgramProgressView {
  percentage: number;
  completedRequired: number;
  totalRequired: number;
  nextCourseId: string | null;
  earnedCompetencyIds: string[];
}
