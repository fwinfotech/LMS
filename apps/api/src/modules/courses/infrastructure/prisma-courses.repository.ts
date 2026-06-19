import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';

import {
  Course,
  type CourseAccessRequirement,
  type CourseSnapshot,
  type CourseState,
} from '../domain/course';
import { CourseConcurrencyError, SlugTakenError } from '../domain/errors';
import type { CoursePage, CourseRepository } from '../domain/ports';

const db = () => getClient('primary');

const isUniqueViolation = (e: unknown): boolean =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

const courseRow = (s: CourseSnapshot) => ({
  tenantId: s.tenantId,
  ownerId: s.ownerId,
  slug: s.slug,
  title: s.title,
  description: s.description,
  metadata: s.metadata as Prisma.InputJsonValue,
  lifecycleState: s.lifecycleState,
  accessRequirement: s.accessRequirement,
  publishedAt: s.publishedAt,
});

const rehydrate = (r: {
  id: string;
  tenantId: string;
  ownerId: string;
  slug: string;
  title: string;
  description: string;
  metadata: unknown;
  lifecycleState: string;
  accessRequirement: string;
  publishedAt: Date | null;
  version: number;
  sections: { id: string; title: string; position: number }[];
}): Course =>
  Course.rehydrate({
    id: r.id,
    tenantId: r.tenantId,
    ownerId: r.ownerId,
    slug: r.slug,
    title: r.title,
    description: r.description,
    metadata: (r.metadata ?? {}) as Record<string, unknown>,
    lifecycleState: r.lifecycleState as CourseState,
    accessRequirement: (r.accessRequirement === 'paid'
      ? 'paid'
      : 'free') as CourseAccessRequirement,
    publishedAt: r.publishedAt,
    version: r.version,
    sections: [...r.sections]
      .sort((a, b) => a.position - b.position)
      .map((x) => ({ id: x.id, title: x.title, position: x.position })),
  });

@Injectable()
export class PrismaCourseRepository implements CourseRepository {
  async create(course: Course): Promise<void> {
    const s = course.snapshot();
    try {
      await db().$transaction(async (tx) => {
        await tx.course.create({ data: { id: s.id, ...courseRow(s) } });
        await this.reconcileSections(tx, s);
        for (const ev of course.pullEvents()) {
          await appendToOutbox(tx, ev, {
            aggregateType: 'Course',
            aggregateId: s.id,
            tenantId: s.tenantId,
          });
        }
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new SlugTakenError(s.slug); // (tenant, slug) raced
      throw e;
    }
  }

  async save(course: Course): Promise<void> {
    const s = course.snapshot();
    try {
      await db().$transaction(async (tx) => {
        // Optimistic concurrency: the update only matches if no one else has bumped the version.
        const res = await tx.course.updateMany({
          where: { id: s.id, version: s.version },
          data: { ...courseRow(s), version: { increment: 1 } },
        });
        if (res.count === 0) throw new CourseConcurrencyError();
        await this.reconcileSections(tx, s);
        for (const ev of course.pullEvents()) {
          await appendToOutbox(tx, ev, {
            aggregateType: 'Course',
            aggregateId: s.id,
            tenantId: s.tenantId,
          });
        }
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new SlugTakenError(s.slug);
      throw e;
    }
  }

  async findById(tenantId: string, id: string): Promise<Course | null> {
    const r = await db().course.findFirst({
      where: { id, tenantId, deletedAt: null },
      include: { sections: true },
    });
    return r ? rehydrate(r) : null;
  }

  async existsBySlug(tenantId: string, slug: string, exceptCourseId?: string): Promise<boolean> {
    const count = await db().course.count({
      where: {
        tenantId,
        slug,
        ...(exceptCourseId !== undefined ? { id: { not: exceptCourseId } } : {}),
      },
    });
    return count > 0;
  }

  async listByOwner(
    tenantId: string,
    ownerId: string,
    opts: { state?: CourseState; page: number; limit: number },
  ): Promise<CoursePage> {
    const where = {
      tenantId,
      ownerId,
      deletedAt: null,
      ...(opts.state !== undefined ? { lifecycleState: opts.state } : {}),
    };
    const [rows, total] = await Promise.all([
      db().course.findMany({
        where,
        include: { _count: { select: { sections: true } } },
        orderBy: { createdAt: 'desc' },
        skip: (opts.page - 1) * opts.limit,
        take: opts.limit,
      }),
      db().course.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        slug: r.slug,
        title: r.title,
        lifecycleState: r.lifecycleState as CourseState,
        publishedAt: r.publishedAt,
        sectionCount: r._count.sections,
        createdAt: r.createdAt,
      })),
      total,
    };
  }

  private async reconcileSections(tx: Prisma.TransactionClient, s: CourseSnapshot): Promise<void> {
    const ids = s.sections.map((x) => x.id);
    await tx.curriculumSection.deleteMany({
      where: { courseId: s.id, ...(ids.length > 0 ? { id: { notIn: ids } } : {}) },
    });
    for (const sec of s.sections) {
      // Course-scoped: a foreign/colliding id matches 0 rows here, then create() throws instead of
      // silently hijacking another course's section.
      const updated = await tx.curriculumSection.updateMany({
        where: { id: sec.id, courseId: s.id },
        data: { position: sec.position, title: sec.title },
      });
      if (updated.count === 0) {
        await tx.curriculumSection.create({
          data: {
            id: sec.id,
            tenantId: s.tenantId,
            courseId: s.id,
            position: sec.position,
            title: sec.title,
          },
        });
      }
    }
  }
}
