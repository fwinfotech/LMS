export interface BlockView {
  id: string;
  kind: string;
  text: string | null;
  assetKey: string | null;
  url: string | null;
  position: number;
}

export interface LessonView {
  id: string;
  courseId: string;
  sectionId: string;
  position: number;
  title: string;
  durationMinutes: number | null;
  published: boolean;
  releaseAt: string | null;
  prerequisiteIds: string[];
  blocks: BlockView[];
}

export interface CurriculumLesson {
  id: string;
  position: number;
  title: string;
  durationMinutes: number | null;
  published: boolean;
  releaseAt: string | null;
  blockCount: number;
}

export interface CurriculumSectionView {
  sectionId: string;
  title: string;
  position: number;
  lessons: CurriculumLesson[];
}

export interface CurriculumView {
  courseId: string;
  sections: CurriculumSectionView[];
}

/** Learner-facing lesson: content withheld unless available (published + released + unlocked). */
export interface LearnerLesson {
  id: string;
  position: number;
  title: string;
  durationMinutes: number | null;
  available: boolean;
  reason: 'available' | 'not_released' | 'locked';
  blocks: BlockView[]; // empty unless available
}

export interface LearnerCurriculumView {
  courseId: string;
  sections: { sectionId: string; title: string; position: number; lessons: LearnerLesson[] }[];
}
