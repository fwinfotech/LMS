export interface CourseProgress {
  completed: number;
  total: number;
  percentage: number;
  completedLessonIds: string[];
}

/** PercentageScore (FR: compute course progress). Clamped 0..100; 0 when a course has no lessons. */
export const percentage = (completed: number, total: number): number =>
  total <= 0 ? 0 : Math.min(100, Math.round((completed / total) * 100));
