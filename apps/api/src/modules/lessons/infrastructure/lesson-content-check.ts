import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { CoursePublishContentCheck } from '../../courses/application/course-content.registry';

const db = () => getClient('primary');

/**
 * Extends the course publish rule (011): every curriculum section must contain at least one PUBLISHED
 * lesson before the course can go live. Registered into 011's CourseContentRegistry by the lessons module.
 */
@Injectable()
export class LessonContentCheck implements CoursePublishContentCheck {
  async unmetContent(tenantId: string, courseId: string): Promise<string[]> {
    const sections = await db().curriculumSection.findMany({
      where: { tenantId, courseId },
      select: { id: true },
    });
    if (sections.length === 0) return []; // the base rule already requires ≥1 section
    const lessons = await db().lesson.findMany({
      where: { tenantId, courseId, published: true, deletedAt: null },
      select: { sectionId: true },
    });
    const sectionsWithPublishedLesson = new Set(lessons.map((l) => l.sectionId));
    const anyEmpty = sections.some((s) => !sectionsWithPublishedLesson.has(s.id));
    return anyEmpty ? ['every_section_needs_a_published_lesson'] : [];
  }
}
