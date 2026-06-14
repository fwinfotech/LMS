import type { Course, CourseState } from './course';

export interface CourseListRow {
  id: string;
  slug: string;
  title: string;
  lifecycleState: CourseState;
  publishedAt: Date | null;
  sectionCount: number;
  createdAt: Date;
}

export interface CoursePage {
  items: CourseListRow[];
  total: number;
}

export interface CourseRepository {
  create(course: Course): Promise<void>;
  save(course: Course): Promise<void>;
  findById(tenantId: string, id: string): Promise<Course | null>;
  existsBySlug(tenantId: string, slug: string, exceptCourseId?: string): Promise<boolean>;
  listByOwner(
    tenantId: string,
    ownerId: string,
    opts: { state?: CourseState; page: number; limit: number },
  ): Promise<CoursePage>;
}
