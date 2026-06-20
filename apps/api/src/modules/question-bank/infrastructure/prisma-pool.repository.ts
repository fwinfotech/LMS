import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';

import type {
  AttemptSelectionData,
  AttemptSelectionRepository,
  CreatePoolArgs,
  PoolData,
  PoolRepository,
} from '../domain/ports';

const db = () => getClient('primary');

@Injectable()
export class PrismaPoolRepository implements PoolRepository {
  async create(args: CreatePoolArgs): Promise<PoolData> {
    return db().$transaction(async (tx) => {
      await tx.pool.create({
        data: {
          id: args.id,
          tenantId: args.tenantId,
          authorId: args.authorId,
          name: args.name,
          selectorTag: args.selectorTag,
          drawCount: args.drawCount,
          createdAt: args.now,
          updatedAt: args.now,
        },
      });
      if (args.bankItemIds.length > 0) {
        await tx.poolItem.createMany({
          data: args.bankItemIds.map((bankItemId) => ({
            tenantId: args.tenantId,
            poolId: args.id,
            bankItemId,
          })),
          skipDuplicates: true,
        });
      }
      return {
        id: args.id,
        tenantId: args.tenantId,
        authorId: args.authorId,
        name: args.name,
        selectorTag: args.selectorTag,
        drawCount: args.drawCount,
      };
    });
  }

  async findById(tenantId: string, id: string): Promise<PoolData | null> {
    const r = await db().pool.findFirst({ where: { id, tenantId, deletedAt: null } });
    return r
      ? {
          id: r.id,
          tenantId: r.tenantId,
          authorId: r.authorId,
          name: r.name,
          selectorTag: r.selectorTag,
          drawCount: r.drawCount,
        }
      : null;
  }

  async eligibleBankItemIds(tenantId: string, poolId: string): Promise<string[]> {
    const pool = await db().pool.findFirst({ where: { id: poolId, tenantId, deletedAt: null } });
    if (!pool) return [];
    if (pool.selectorTag !== null) {
      const items = await db().bankItem.findMany({
        where: { tenantId, deletedAt: null, tags: { has: pool.selectorTag } },
        select: { id: true },
      });
      return items.map((i) => i.id);
    }
    // explicit-set pool: live (non-deleted) members only
    const members = await db().poolItem.findMany({
      where: { poolId, tenantId },
      select: { bankItemId: true },
    });
    const ids = members.map((m) => m.bankItemId);
    if (ids.length === 0) return [];
    const live = await db().bankItem.findMany({
      where: { id: { in: ids }, tenantId, deletedAt: null },
      select: { id: true },
    });
    return live.map((i) => i.id);
  }

  async eligibleCount(tenantId: string, poolId: string): Promise<number> {
    return (await this.eligibleBankItemIds(tenantId, poolId)).length;
  }
}

@Injectable()
export class PrismaAttemptSelectionRepository implements AttemptSelectionRepository {
  async find(
    tenantId: string,
    submissionId: string,
    poolId: string,
  ): Promise<AttemptSelectionData | null> {
    const r = await db().attemptSelection.findFirst({
      where: { tenantId, submissionId, poolId },
    });
    return r
      ? {
          submissionId: r.submissionId,
          poolId: r.poolId,
          selectedQuestionIds: r.selectedQuestionIds,
        }
      : null;
  }

  async drawAndPersist(args: {
    id: string;
    tenantId: string;
    submissionId: string;
    poolId: string;
    candidateQuestionIds: readonly string[];
    drawCount: number;
    now: Date;
  }): Promise<AttemptSelectionData> {
    const candidates = [...args.candidateQuestionIds];
    // Server-side random draw of N — ORDER BY random() over the (fixed, allow-listed) candidate id set.
    // No Math.random in code under test; the draw is a single Postgres round-trip.
    let selected: string[];
    if (candidates.length <= args.drawCount) {
      selected = candidates;
    } else {
      const rows = await db().$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT id FROM unnest(${candidates}::uuid[]) AS id
        ORDER BY random()
        LIMIT ${args.drawCount}
      `);
      selected = rows.map((r) => r.id);
    }
    try {
      await db().attemptSelection.create({
        data: {
          id: args.id,
          tenantId: args.tenantId,
          submissionId: args.submissionId,
          poolId: args.poolId,
          selectedQuestionIds: selected,
          drawnAt: args.now,
        },
      });
      return {
        submissionId: args.submissionId,
        poolId: args.poolId,
        selectedQuestionIds: selected,
      };
    } catch (e) {
      // lost the unique(submission, pool) race → return the selection that won (INV-4: fixed per attempt)
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const existing = await this.find(args.tenantId, args.submissionId, args.poolId);
        if (existing) return existing;
      }
      throw e;
    }
  }
}
