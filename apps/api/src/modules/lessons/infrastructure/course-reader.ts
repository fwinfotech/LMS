import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

const db = () => getClient('primary');

export interface CourseReadModel {
  published: boolean;
  sections: { id: string; title: string; position: number }[];
}

/** Read-only access to a course's published state + sections (owned by 011) for learner curriculum. */
@Injectable()
export class CourseReader {
  async read(tenantId: string, courseId: string): Promise<CourseReadModel | null> {
    const c = await db().course.findFirst({
      where: { id: courseId, tenantId, deletedAt: null },
      include: { sections: true },
    });
    if (!c) return null;
    return {
      published: c.lifecycleState === 'published',
      sections: [...c.sections]
        .sort((a, b) => a.position - b.position)
        .map((s) => ({ id: s.id, title: s.title, position: s.position })),
    };
  }
}
