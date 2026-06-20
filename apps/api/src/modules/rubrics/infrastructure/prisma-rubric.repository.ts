import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';

import type { RubricGridContent, RubricRepository } from '../domain/ports';
import type { RubricCriterionData, RubricData } from '../domain/rubric';

const db = () => getClient('primary');

type CriterionWithLevels = {
  id: string;
  position: number;
  label: string;
  weight: number;
  levels: { id: string; position: number; label: string; points: number }[];
};

const toCriterion = (c: CriterionWithLevels): RubricCriterionData => ({
  id: c.id,
  position: c.position,
  label: c.label,
  weight: c.weight,
  levels: [...c.levels]
    .sort((a, b) => a.position - b.position)
    .map((l) => ({ id: l.id, position: l.position, label: l.label, points: l.points })),
});

const writeGrid = async (
  tx: Prisma.TransactionClient,
  tenantId: string,
  rubricId: string,
  grid: RubricGridContent,
): Promise<void> => {
  for (const c of grid.criteria) {
    const criterion = await tx.rubricCriterion.create({
      data: {
        tenantId,
        rubricId,
        position: c.position,
        label: c.label,
        weight: c.weight,
      },
    });
    await tx.rubricLevel.createMany({
      data: c.levels.map((l) => ({
        tenantId,
        criterionId: criterion.id,
        position: l.position,
        label: l.label,
        points: l.points,
      })),
    });
  }
};

@Injectable()
export class PrismaRubricRepository implements RubricRepository {
  async create(args: {
    id: string;
    tenantId: string;
    authorId: string;
    grid: RubricGridContent;
    now: Date;
  }): Promise<RubricData> {
    await db().$transaction(async (tx) => {
      await tx.rubric.create({
        data: {
          id: args.id,
          tenantId: args.tenantId,
          authorId: args.authorId,
          name: args.grid.name,
          createdAt: args.now,
          updatedAt: args.now,
        },
      });
      await writeGrid(tx, args.tenantId, args.id, args.grid);
    });
    const created = await this.findById(args.tenantId, args.id);
    if (!created) throw new Error('rubric vanished after create');
    return created;
  }

  async findById(tenantId: string, id: string): Promise<RubricData | null> {
    const r = await db().rubric.findFirst({
      where: { id, tenantId, deletedAt: null },
      include: { criteria: { include: { levels: true } } },
    });
    if (!r) return null;
    return {
      id: r.id,
      tenantId: r.tenantId,
      authorId: r.authorId,
      name: r.name,
      criteria: [...r.criteria]
        .sort((a, b) => a.position - b.position)
        .map((c) => toCriterion(c as CriterionWithLevels)),
    };
  }

  async list(
    tenantId: string,
    page: number,
    pageSize: number,
  ): Promise<{ items: RubricData[]; total: number }> {
    const where: Prisma.RubricWhereInput = { tenantId, deletedAt: null };
    const [rows, total] = await Promise.all([
      db().rubric.findMany({
        where,
        include: { criteria: { include: { levels: true } } },
        orderBy: { updatedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      db().rubric.count({ where }),
    ]);
    const items = rows.map(
      (r): RubricData => ({
        id: r.id,
        tenantId: r.tenantId,
        authorId: r.authorId,
        name: r.name,
        criteria: [...r.criteria]
          .sort((a, b) => a.position - b.position)
          .map((c) => toCriterion(c as CriterionWithLevels)),
      }),
    );
    return { items, total };
  }

  async replaceGrid(
    tenantId: string,
    id: string,
    grid: RubricGridContent,
    now: Date,
  ): Promise<RubricData> {
    await db().$transaction(async (tx) => {
      // criteria (and their levels via cascade) are replaced wholesale
      await tx.rubricCriterion.deleteMany({ where: { rubricId: id, tenantId } });
      await tx.rubric.updateMany({
        where: { id, tenantId, deletedAt: null },
        data: { name: grid.name, updatedAt: now },
      });
      await writeGrid(tx, tenantId, id, grid);
    });
    const updated = await this.findById(tenantId, id);
    if (!updated) throw new Error('rubric vanished after replace');
    return updated;
  }

  async softDelete(tenantId: string, id: string, now: Date): Promise<void> {
    await db().rubric.updateMany({ where: { id, tenantId }, data: { deletedAt: now } });
  }
}
