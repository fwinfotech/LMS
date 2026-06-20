import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';
import type { DomainEvent } from '@repo/shared-kernel';

import {
  LegalHoldAlreadyActiveError,
  type LegalHoldPort,
  type LegalHoldRow,
  type ListHoldsFilter,
  type PagedHolds,
  type PlaceHoldInput,
} from '../domain/legal-hold';

const db = () => getClient('primary');

const event = (name: string, tenantId: string, payload: Record<string, unknown>): DomainEvent => ({
  name,
  occurredAt: new Date(),
  tenantId,
  payload,
});

/** Postgres unique-violation (Prisma P2002) — the partial-unique active-hold index trips it. */
const isUniqueViolation = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && 'code' in e && (e as { code?: unknown }).code === 'P2002';

const mapRow = (r: {
  id: string;
  tenantId: string;
  subjectId: string;
  reason: string;
  placedById: string;
  placedAt: Date;
  liftedById: string | null;
  liftedAt: Date | null;
}): LegalHoldRow => ({
  id: r.id,
  tenantId: r.tenantId,
  subjectId: r.subjectId,
  reason: r.reason,
  placedById: r.placedById,
  placedAt: r.placedAt,
  liftedById: r.liftedById,
  liftedAt: r.liftedAt,
});

/**
 * Prisma adapter for the legal-hold store (037). Place persists + emits `LegalHoldPlaced` in one tx;
 * a second active hold trips the partial-unique index → `LegalHoldAlreadyActiveError`. Lift sets the
 * lifted fields + emits `LegalHoldLifted`. All reads are tenant-scoped (Art. IV, FR-012).
 */
@Injectable()
export class PrismaLegalHoldRepository implements LegalHoldPort {
  async place(input: PlaceHoldInput): Promise<LegalHoldRow> {
    try {
      return await db().$transaction(async (tx) => {
        const row = await tx.legalHold.create({
          data: {
            id: input.id,
            tenantId: input.tenantId,
            subjectId: input.subjectId,
            reason: input.reason,
            placedById: input.placedById,
            placedAt: input.placedAt,
          },
        });
        await appendToOutbox(
          tx,
          event('LegalHoldPlaced', input.tenantId, {
            holdId: input.id,
            subjectId: input.subjectId,
          }),
          { aggregateType: 'LegalHold', aggregateId: input.id, tenantId: input.tenantId },
        );
        return mapRow(row);
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new LegalHoldAlreadyActiveError();
      throw e;
    }
  }

  async findById(tenantId: string, id: string): Promise<LegalHoldRow | null> {
    const r = await db().legalHold.findFirst({ where: { id, tenantId } });
    return r ? mapRow(r) : null;
  }

  async findActiveForSubject(tenantId: string, subjectId: string): Promise<LegalHoldRow | null> {
    const r = await db().legalHold.findFirst({
      where: { tenantId, subjectId, liftedAt: null },
      orderBy: { placedAt: 'desc' },
    });
    return r ? mapRow(r) : null;
  }

  async lift(
    tenantId: string,
    id: string,
    liftedById: string,
    liftedAt: Date,
  ): Promise<LegalHoldRow> {
    return db().$transaction(async (tx) => {
      await tx.legalHold.updateMany({
        where: { id, tenantId, liftedAt: null },
        data: { liftedById, liftedAt },
      });
      const row = await tx.legalHold.findFirst({ where: { id, tenantId } });
      await appendToOutbox(
        tx,
        event('LegalHoldLifted', tenantId, { holdId: id, subjectId: row?.subjectId ?? null }),
        { aggregateType: 'LegalHold', aggregateId: id, tenantId },
      );
      return mapRow(row!);
    });
  }

  async list(tenantId: string, filter: ListHoldsFilter): Promise<PagedHolds> {
    const where = {
      tenantId,
      ...(filter.subjectId !== undefined ? { subjectId: filter.subjectId } : {}),
      ...(filter.active === true ? { liftedAt: null } : {}),
      ...(filter.active === false ? { liftedAt: { not: null } } : {}),
    };
    const [rows, total] = await Promise.all([
      db().legalHold.findMany({
        where,
        orderBy: { placedAt: 'desc' },
        skip: (filter.page - 1) * filter.pageSize,
        take: filter.pageSize,
      }),
      db().legalHold.count({ where }),
    ]);
    return { items: rows.map(mapRow), total, page: filter.page, pageSize: filter.pageSize };
  }
}
