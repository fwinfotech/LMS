import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';

import type { BlockKind } from '../domain/content-block';
import { Lesson, type LessonSnapshot } from '../domain/lesson';
import type { LessonRepository } from '../domain/ports';

const db = () => getClient('primary');

const lessonRow = (s: LessonSnapshot) => ({
  tenantId: s.tenantId,
  courseId: s.courseId,
  sectionId: s.sectionId,
  position: s.position,
  title: s.title,
  durationMinutes: s.durationMinutes,
  published: s.published,
  releaseAt: s.releaseAt,
  prerequisiteIds: s.prerequisiteIds as unknown as Prisma.InputJsonValue,
});

interface LessonRowWithBlocks {
  id: string;
  tenantId: string;
  courseId: string;
  sectionId: string;
  position: number;
  title: string;
  durationMinutes: number | null;
  published: boolean;
  releaseAt: Date | null;
  prerequisiteIds: unknown;
  blocks: {
    id: string;
    kind: string;
    text: string | null;
    assetKey: string | null;
    url: string | null;
    position: number;
  }[];
}

const toSnapshot = (r: LessonRowWithBlocks): LessonSnapshot => ({
  id: r.id,
  tenantId: r.tenantId,
  courseId: r.courseId,
  sectionId: r.sectionId,
  position: r.position,
  title: r.title,
  durationMinutes: r.durationMinutes,
  published: r.published,
  releaseAt: r.releaseAt,
  prerequisiteIds: Array.isArray(r.prerequisiteIds)
    ? r.prerequisiteIds.filter((x): x is string => typeof x === 'string')
    : [],
  blocks: [...r.blocks]
    .sort((a, b) => a.position - b.position)
    .map((b) => ({
      id: b.id,
      kind: b.kind as BlockKind,
      text: b.text,
      assetKey: b.assetKey,
      url: b.url,
      position: b.position,
    })),
});

@Injectable()
export class PrismaLessonRepository implements LessonRepository {
  async create(lesson: Lesson): Promise<void> {
    const s = lesson.snapshot();
    await db().$transaction(async (tx) => {
      await tx.lesson.create({ data: { id: s.id, ...lessonRow(s) } });
      await reconcileBlocks(tx, s);
    });
  }

  async save(lesson: Lesson): Promise<void> {
    const s = lesson.snapshot();
    await db().$transaction(async (tx) => {
      await tx.lesson.updateMany({
        where: { id: s.id, tenantId: s.tenantId, deletedAt: null }, // never edit a soft-deleted lesson
        data: lessonRow(s),
      });
      await reconcileBlocks(tx, s);
    });
  }

  async remove(tenantId: string, id: string, now: Date): Promise<void> {
    await db().lesson.updateMany({ where: { id, tenantId }, data: { deletedAt: now } });
  }

  async findById(tenantId: string, id: string): Promise<Lesson | null> {
    const r = await db().lesson.findFirst({
      where: { id, tenantId, deletedAt: null },
      include: { blocks: true },
    });
    return r ? Lesson.rehydrate(toSnapshot(r)) : null;
  }

  async listBySection(tenantId: string, sectionId: string): Promise<LessonSnapshot[]> {
    const rows = await db().lesson.findMany({
      where: { tenantId, sectionId, deletedAt: null },
      include: { blocks: true },
      orderBy: { position: 'asc' },
    });
    return rows.map(toSnapshot);
  }

  async listByCourse(tenantId: string, courseId: string): Promise<LessonSnapshot[]> {
    const rows = await db().lesson.findMany({
      where: { tenantId, courseId, deletedAt: null },
      include: { blocks: true },
      orderBy: { position: 'asc' },
    });
    return rows.map(toSnapshot);
  }

  async setPositions(
    tenantId: string,
    sectionId: string,
    orderedIds: readonly string[],
  ): Promise<void> {
    await db().$transaction(async (tx) => {
      for (let i = 0; i < orderedIds.length; i += 1) {
        await tx.lesson.updateMany({
          where: { id: orderedIds[i], tenantId, sectionId },
          data: { position: i },
        });
      }
    });
  }
}

const reconcileBlocks = async (tx: Prisma.TransactionClient, s: LessonSnapshot): Promise<void> => {
  const ids = s.blocks.map((b) => b.id);
  await tx.contentBlock.deleteMany({
    where: {
      tenantId: s.tenantId,
      lessonId: s.id,
      ...(ids.length > 0 ? { id: { notIn: ids } } : {}),
    },
  });
  for (const b of s.blocks) {
    const updated = await tx.contentBlock.updateMany({
      where: { id: b.id, tenantId: s.tenantId, lessonId: s.id },
      data: { position: b.position, kind: b.kind, text: b.text, assetKey: b.assetKey, url: b.url },
    });
    if (updated.count === 0) {
      await tx.contentBlock.create({
        data: {
          id: b.id,
          tenantId: s.tenantId,
          lessonId: s.id,
          position: b.position,
          kind: b.kind,
          text: b.text,
          assetKey: b.assetKey,
          url: b.url,
        },
      });
    }
  }
};
