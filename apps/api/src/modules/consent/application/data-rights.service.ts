import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';
import { NotFoundError } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import { CRYPTO_SHRED, DATA_EXPORT_REPOSITORY, ERASURE_REPOSITORY } from '../consent.tokens';
import { SubjectErasedError } from '../domain/errors';
import type {
  CryptoShredPort,
  DataExportRepository,
  ErasureRepository,
  ErasureRow,
  ExportRow,
} from '../domain/ports';
import type { ErasureView, ExportView } from './dto';
import { ErasureExecutor } from './erasure-executor.service';
import { ExportFulfiller } from './export-fulfiller.service';

/**
 * Data-subject rights use cases (FR-007/008). A request is recorded, then fulfilled. Fulfilment runs
 * inline here (single-process) via the same fulfiller/executor a worker would call; moving it fully
 * off the request path is a documented follow-up (003 queue / 026 lifecycle).
 */
@Injectable()
export class DataRightsService {
  constructor(
    @Inject(DATA_EXPORT_REPOSITORY) private readonly exports: DataExportRepository,
    @Inject(ERASURE_REPOSITORY) private readonly erasures: ErasureRepository,
    @Inject(CRYPTO_SHRED) private readonly shred: CryptoShredPort,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
    private readonly fulfiller: ExportFulfiller,
    private readonly executor: ErasureExecutor,
  ) {}

  async requestExport(tenantId: string, subjectId: string): Promise<ExportView> {
    if (await this.shred.isErased(tenantId, subjectId)) throw new SubjectErasedError();
    // Coalesce retries: reuse an in-flight export instead of producing another cleartext snapshot.
    const inflight = await this.exports.findInflightForSubject(tenantId, subjectId);
    if (inflight) return toExportView(inflight);
    const id = this.ids.uuid();
    await this.exports.create({ id, tenantId, subjectId });
    await this.audit.record({
      action: 'data_rights.export_requested',
      tenantId,
      actorId: subjectId,
      resource: 'export',
      resourceId: id,
      occurredAt: this.clock.now(),
    });
    try {
      await this.fulfiller.fulfill(tenantId, id);
    } catch {
      // failure is persisted on the request row by the fulfiller; the caller sees status=failed
    }
    return toExportView(this.must(await this.exports.findById(tenantId, id)));
  }

  async getExport(tenantId: string, subjectId: string, id: string): Promise<ExportView> {
    const row = await this.exports.findById(tenantId, id);
    if (!row || row.subjectId !== subjectId) throw new NotFoundError('Export request not found');
    return toExportView(row);
  }

  async requestErasure(tenantId: string, subjectId: string): Promise<ErasureView> {
    // Erasure is once-per-subject, but a prior non-completed (failed/stuck) request MUST be retryable
    // so a subject is never left permanently half-erased.
    const existing = await this.erasures.findLatestForSubject(tenantId, subjectId);
    if (existing) return this.resume(tenantId, existing);

    const id = this.ids.uuid();
    try {
      await this.erasures.create({ id, tenantId, subjectId });
    } catch {
      // lost the @@unique([tenantId, subjectId]) race — resume whichever request won
      const winner = await this.erasures.findLatestForSubject(tenantId, subjectId);
      if (winner) return this.resume(tenantId, winner);
      throw new Error('erasure request could not be created');
    }
    await this.audit.record({
      action: 'data_rights.erasure_requested',
      tenantId,
      actorId: subjectId,
      resource: 'erasure',
      resourceId: id,
      occurredAt: this.clock.now(),
    });
    return this.runErasure(tenantId, id);
  }

  /** Return a completed erasure as-is; otherwise (pending/processing/failed) re-run the idempotent executor. */
  private async resume(tenantId: string, row: ErasureRow): Promise<ErasureView> {
    if (row.status === 'completed') return toErasureView(row);
    return this.runErasure(tenantId, row.id);
  }

  private async runErasure(tenantId: string, id: string): Promise<ErasureView> {
    try {
      await this.executor.execute(tenantId, id);
    } catch {
      // failure is persisted on the request row by the executor; the caller sees status=failed
    }
    return toErasureView(this.must(await this.erasures.findById(tenantId, id)));
  }

  async getErasure(tenantId: string, subjectId: string, id: string): Promise<ErasureView> {
    const row = await this.erasures.findById(tenantId, id);
    if (!row || row.subjectId !== subjectId) throw new NotFoundError('Erasure request not found');
    return toErasureView(row);
  }

  private must<T>(row: T | null): T {
    if (row === null) throw new NotFoundError('Request not found');
    return row;
  }
}

const toExportView = (r: ExportRow): ExportView => ({
  id: r.id,
  status: r.status,
  requestedAt: r.requestedAt.toISOString(),
  completedAt: r.completedAt?.toISOString() ?? null,
  ...(r.result != null ? { result: r.result } : {}),
});

const toErasureView = (r: ErasureRow): ErasureView => ({
  id: r.id,
  status: r.status,
  requestedAt: r.requestedAt.toISOString(),
  completedAt: r.completedAt?.toISOString() ?? null,
});
