import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';
import type { DomainEvent } from '@repo/shared-kernel';

import type { LedgerEntry } from '../domain/consent-state';
import type {
  AppendConsentInput,
  ConsentLedgerPort,
  ConsentPurposeRepository,
  DataExportRepository,
  ErasureRepository,
  ErasureRow,
  ExportRow,
  PurposeRow,
  RequestStatus,
} from '../domain/ports';
import { DEFAULT_PURPOSES } from '../domain/purpose';

const db = () => getClient('primary');

/** True when a ledger row's evidence marks it as recorded by a guardian on the subject's behalf (036). */
const actedByGuardian = (evidence: unknown): boolean =>
  typeof evidence === 'object' &&
  evidence !== null &&
  (evidence as Record<string, unknown>).actedBy === 'guardian';

const event = (name: string, tenantId: string, payload: Record<string, unknown>): DomainEvent => ({
  name,
  occurredAt: new Date(),
  tenantId,
  payload,
});

@Injectable()
export class PrismaConsentLedger implements ConsentLedgerPort {
  async append(input: AppendConsentInput): Promise<void> {
    await db().$transaction(async (tx) => {
      await tx.consentRecord.create({
        data: {
          id: input.id,
          tenantId: input.tenantId,
          subjectId: input.subjectId,
          purpose: input.purpose,
          basis: input.basis,
          granted: input.granted,
          wordingVersion: input.wordingVersion,
          evidence: input.evidence as Prisma.InputJsonValue,
        },
      });
      await appendToOutbox(
        tx,
        event(input.granted ? 'ConsentGranted' : 'ConsentWithdrawn', input.tenantId, {
          subjectId: input.subjectId,
          purpose: input.purpose,
          basis: input.basis,
        }),
        { aggregateType: 'Consent', aggregateId: input.id, tenantId: input.tenantId },
      );
    });
  }

  async latest(tenantId: string, subjectId: string, purpose: string): Promise<LedgerEntry | null> {
    const r = await db().consentRecord.findFirst({
      where: { tenantId, subjectId, purpose },
      // uuid v7 ids are time-sortable, so id breaks createdAt ties deterministically (last write wins).
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return r
      ? {
          granted: r.granted,
          basis: r.basis,
          wordingVersion: r.wordingVersion,
          createdAt: r.createdAt,
          actedByGuardian: actedByGuardian(r.evidence),
        }
      : null;
  }

  async listForSubject(
    tenantId: string,
    subjectId: string,
  ): Promise<ReadonlyArray<LedgerEntry & { purpose: string }>> {
    const rows = await db().consentRecord.findMany({
      where: { tenantId, subjectId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return rows.map((r) => ({
      purpose: r.purpose,
      granted: r.granted,
      basis: r.basis,
      wordingVersion: r.wordingVersion,
      createdAt: r.createdAt,
      actedByGuardian: actedByGuardian(r.evidence),
    }));
  }
}

const toPurposeRow = (r: {
  key: string;
  name: string;
  description: string;
  defaultBasis: string;
  wordingVersion: string;
  validityDays: number | null;
  active: boolean;
}): PurposeRow => r;

@Injectable()
export class PrismaConsentPurposeRepository implements ConsentPurposeRepository {
  async ensureSeeded(tenantId: string): Promise<void> {
    await db().consentPurpose.createMany({
      data: DEFAULT_PURPOSES.map((p) => ({
        tenantId,
        key: p.key,
        name: p.name,
        description: p.description,
        defaultBasis: p.defaultBasis,
        validityDays: p.validityDays,
        wordingVersion: 'v1',
        active: true,
      })),
      skipDuplicates: true,
    });
  }

  async list(tenantId: string): Promise<readonly PurposeRow[]> {
    const rows = await db().consentPurpose.findMany({
      where: { tenantId },
      orderBy: { key: 'asc' },
    });
    return rows.map(toPurposeRow);
  }

  async findByKey(tenantId: string, key: string): Promise<PurposeRow | null> {
    const r = await db().consentPurpose.findUnique({ where: { tenantId_key: { tenantId, key } } });
    return r ? toPurposeRow(r) : null;
  }
}

@Injectable()
export class PrismaDataExportRepository implements DataExportRepository {
  async create(row: { id: string; tenantId: string; subjectId: string }): Promise<void> {
    await db().$transaction(async (tx) => {
      await tx.dataExportRequest.create({ data: row });
      await appendToOutbox(
        tx,
        event('DataExportRequested', row.tenantId, { subjectId: row.subjectId, requestId: row.id }),
        { aggregateType: 'DataExportRequest', aggregateId: row.id, tenantId: row.tenantId },
      );
    });
  }

  async findById(tenantId: string, id: string): Promise<ExportRow | null> {
    return mapExport(await db().dataExportRequest.findFirst({ where: { id, tenantId } }));
  }

  async findInflightForSubject(tenantId: string, subjectId: string): Promise<ExportRow | null> {
    return mapExport(
      await db().dataExportRequest.findFirst({
        where: { tenantId, subjectId, status: { in: ['pending', 'processing'] } },
        orderBy: { requestedAt: 'desc' },
      }),
    );
  }

  async complete(tenantId: string, id: string, result: unknown, now: Date): Promise<void> {
    await db().dataExportRequest.updateMany({
      where: { id, tenantId },
      data: { status: 'completed', result: result as Prisma.InputJsonValue, completedAt: now },
    });
  }

  async fail(tenantId: string, id: string, error: string, now: Date): Promise<void> {
    await db().dataExportRequest.updateMany({
      where: { id, tenantId },
      data: { status: 'failed', error, completedAt: now },
    });
  }

  async scrubForSubject(tenantId: string, subjectId: string): Promise<void> {
    await db().dataExportRequest.updateMany({
      where: { tenantId, subjectId },
      data: { result: Prisma.DbNull, error: null },
    });
  }

  async cancelInflightForSubject(tenantId: string, subjectId: string, now: Date): Promise<number> {
    const r = await db().dataExportRequest.updateMany({
      where: { tenantId, subjectId, status: { in: ['pending', 'processing'] } },
      data: { status: 'cancelled', result: Prisma.DbNull, error: null, completedAt: now },
    });
    return r.count;
  }

  async markDead(tenantId: string, id: string, error: string, now: Date): Promise<void> {
    await db().dataExportRequest.updateMany({
      where: { id, tenantId },
      data: { status: 'dead', error, completedAt: now },
    });
  }
}

const mapExport = (
  r: {
    id: string;
    tenantId: string;
    subjectId: string;
    status: string;
    result: unknown;
    error: string | null;
    requestedAt: Date;
    completedAt: Date | null;
  } | null,
): ExportRow | null =>
  r
    ? {
        id: r.id,
        tenantId: r.tenantId,
        subjectId: r.subjectId,
        status: r.status as RequestStatus,
        result: r.result,
        error: r.error,
        requestedAt: r.requestedAt,
        completedAt: r.completedAt,
      }
    : null;

@Injectable()
export class PrismaErasureRepository implements ErasureRepository {
  async create(row: { id: string; tenantId: string; subjectId: string }): Promise<void> {
    await db().$transaction(async (tx) => {
      await tx.erasureRequest.create({ data: row });
      await appendToOutbox(
        tx,
        event('ErasureRequested', row.tenantId, { subjectId: row.subjectId, requestId: row.id }),
        { aggregateType: 'ErasureRequest', aggregateId: row.id, tenantId: row.tenantId },
      );
    });
  }

  async findById(tenantId: string, id: string): Promise<ErasureRow | null> {
    return this.map(await db().erasureRequest.findFirst({ where: { id, tenantId } }));
  }

  async findLatestForSubject(tenantId: string, subjectId: string): Promise<ErasureRow | null> {
    return this.map(
      await db().erasureRequest.findFirst({
        where: { tenantId, subjectId },
        orderBy: { requestedAt: 'desc' },
      }),
    );
  }

  async complete(tenantId: string, id: string, now: Date): Promise<void> {
    await db().$transaction(async (tx) => {
      const r = await tx.erasureRequest.findFirst({ where: { id, tenantId } });
      if (!r) return;
      await tx.erasureRequest.updateMany({
        where: { id, tenantId },
        data: { status: 'completed', completedAt: now },
      });
      await appendToOutbox(
        tx,
        event('ErasureCompleted', tenantId, { subjectId: r.subjectId, requestId: id }),
        { aggregateType: 'ErasureRequest', aggregateId: id, tenantId },
      );
    });
  }

  async fail(tenantId: string, id: string, error: string, now: Date): Promise<void> {
    await db().erasureRequest.updateMany({
      where: { id, tenantId },
      data: { status: 'failed', error, completedAt: now },
    });
  }

  async markHeld(tenantId: string, id: string, now: Date): Promise<void> {
    await db().erasureRequest.updateMany({
      where: { id, tenantId },
      data: { status: 'held', heldAt: now },
    });
  }

  async markDead(tenantId: string, id: string, error: string, now: Date): Promise<void> {
    await db().erasureRequest.updateMany({
      where: { id, tenantId },
      data: { status: 'dead', error, completedAt: now },
    });
  }

  async findHeldForSubject(tenantId: string, subjectId: string): Promise<ErasureRow | null> {
    return this.map(
      await db().erasureRequest.findFirst({
        where: { tenantId, subjectId, status: 'held' },
        orderBy: { requestedAt: 'desc' },
      }),
    );
  }

  async resume(tenantId: string, id: string): Promise<void> {
    // Re-arm the request and re-emit the fulfilment event in one tx so the worker re-drives it (FR-011).
    await db().$transaction(async (tx) => {
      const r = await tx.erasureRequest.findFirst({ where: { id, tenantId } });
      if (!r || r.status !== 'held') return;
      await tx.erasureRequest.updateMany({
        where: { id, tenantId },
        data: { status: 'pending', heldAt: null, error: null },
      });
      await appendToOutbox(
        tx,
        event('ErasureRequested', tenantId, { subjectId: r.subjectId, requestId: id }),
        { aggregateType: 'ErasureRequest', aggregateId: id, tenantId },
      );
    });
  }

  async findHeldOlderThan(cutoff: Date, limit: number): Promise<ErasureRow[]> {
    const rows = await db().erasureRequest.findMany({
      where: { status: 'held', heldAt: { lt: cutoff } },
      orderBy: { heldAt: 'asc' },
      take: limit,
    });
    return rows.map((r) => this.map(r)).filter((r): r is ErasureRow => r !== null);
  }

  private map(
    r: {
      id: string;
      tenantId: string;
      subjectId: string;
      status: string;
      error: string | null;
      heldAt: Date | null;
      requestedAt: Date;
      completedAt: Date | null;
    } | null,
  ): ErasureRow | null {
    return r
      ? {
          id: r.id,
          tenantId: r.tenantId,
          subjectId: r.subjectId,
          status: r.status as RequestStatus,
          error: r.error,
          heldAt: r.heldAt,
          requestedAt: r.requestedAt,
          completedAt: r.completedAt,
        }
      : null;
  }
}
