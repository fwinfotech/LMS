export interface CourseSectionView {
  id: string;
  title: string;
  position: number;
}

export interface CourseView {
  id: string;
  slug: string;
  title: string;
  description: string;
  metadata: Record<string, unknown>;
  lifecycleState: string;
  accessRequirement: string; // 'free' | 'paid' (035)
  publishedAt: string | null;
  ownerId: string;
  sections: CourseSectionView[];
}

export interface CourseListView {
  id: string;
  slug: string;
  title: string;
  lifecycleState: string;
  publishedAt: string | null;
  sectionCount: number;
  createdAt: string;
}

export interface CoursesPageView {
  items: CourseListView[];
  total: number;
  page: number;
  limit: number;
}
