import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { ErasedSubjectReferencePort } from '../domain/erased-subject-reference';

const db = () => getClient('primary');

/**
 * Prisma adapter for the erased-subject pseudonym map (037, FR-009). `mint` is write-once per
 * (tenant, subject) — a redelivered erasure leaves a single row. `resolve` maps a batch of subjectIds
 * to their pseudonyms for the audit read projection; tenant-scoped (Art. IV, FR-012).
 */
@Injectable()
export class PrismaErasedSubjectReferenceRepository implements ErasedSubjectReferencePort {
  async mint(tenantId: string, subjectId: string, pseudonym: string, now: Date): Promise<void> {
    await db().erasedSubjectReference.upsert({
      where: { tenantId_subjectId: { tenantId, subjectId } },
      create: { tenantId, subjectId, pseudonym, erasedAt: now },
      update: {}, // write-once: never overwrite an existing pseudonym
    });
  }

  async resolve(
    tenantId: string,
    subjectIds: ReadonlyArray<string>,
  ): Promise<ReadonlyMap<string, string>> {
    if (subjectIds.length === 0) return new Map();
    const rows = await db().erasedSubjectReference.findMany({
      where: { tenantId, subjectId: { in: [...new Set(subjectIds)] } },
      select: { subjectId: true, pseudonym: true },
    });
    return new Map(rows.map((r) => [r.subjectId, r.pseudonym]));
  }
}
