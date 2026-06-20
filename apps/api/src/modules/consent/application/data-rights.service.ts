import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';
import { NotFoundError } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import type { LegalHoldPort } from '../../legal-hold/domain/legal-hold';
import { LEGAL_HOLD_PORT } from '../../legal-hold/legal-hold.tokens';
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

/**
 * Data-subject rights use cases (FR-007/008). 037: a request is ACCEPTED off the request path — it
 * persists `pending` and emits an outbox event (the repository's `create` appends `DataExportRequested`/
 * `ErasureRequested`); the worker fulfils via the registry fan-out. An erasure for a subject under an
 * active `LegalHold` is recorded `held` (suspended) and never enqueued (FR-010).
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
    @Inject(LEGAL_HOLD_PORT) private readonly holds: LegalHoldPort,
  ) {}

  async requestExport(tenantId: string, subjectId: string): Promise<ExportView> {
    if (await this.shred.isErased(tenantId, subjectId)) throw new SubjectErasedError();
    // Coalesce retries: reuse an in-flight export instead of producing another cleartext snapshot.
    const inflight = await this.exports.findInflightForSubject(tenantId, subjectId);
    if (inflight) return toExportView(inflight);
    const id = this.ids.uuid();
    // create persists `pending` + appends the fulfilment event to the outbox (off the request path).
    await this.exports.create({ id, tenantId, subjectId });
    await this.audit.record({
      action: 'data_rights.export_requested',
      tenantId,
      actorId: subjectId,
      resource: 'export',
      resourceId: id,
      occurredAt: this.clock.now(),
    });
    return toExportView(this.must(await this.exports.findById(tenantId, id)));
  }

  async getExport(tenantId: string, subjectId: string, id: string): Promise<ExportView> {
    const row = await this.exports.findById(tenantId, id);
    if (!row || row.subjectId !== subjectId) throw new NotFoundError('Export request not found');
    return toExportView(row);
  }

  async requestErasure(tenantId: string, subjectId: string): Promise<ErasureView> {
    // Erasure is once-per-subject, but a prior non-completed (failed/stuck/held) request MUST be
    // retryable so a subject is never left permanently half-erased.
    const existing = await this.erasures.findLatestForSubject(tenantId, subjectId);
    if (existing) return this.resumeExisting(tenantId, existing);

    const id = this.ids.uuid();
    try {
      // create persists `pending` + appends `ErasureRequested` to the outbox (off the request path).
      await this.erasures.create({ id, tenantId, subjectId });
    } catch {
      // lost the @@unique([tenantId, subjectId]) race — resume whichever request won
      const winner = await this.erasures.findLatestForSubject(tenantId, subjectId);
      if (winner) return this.resumeExisting(tenantId, winner);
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
    return this.holdOrAccept(tenantId, subjectId, id);
  }

  /**
   * If an active legal hold covers the subject, suspend the new request as `held` (FR-010) and emit
   * `ErasureHeld` audit; otherwise leave it `pending` for the worker. The outbox event was already
   * appended by `create` — when held, the worker subscriber re-checks the hold and re-suspends, so a
   * held subject is never erased even if the event is dispatched.
   */
  private async holdOrAccept(
    tenantId: string,
    subjectId: string,
    id: string,
  ): Promise<ErasureView> {
    const activeHold = await this.holds.findActiveForSubject(tenantId, subjectId);
    if (activeHold) {
      const now = this.clock.now();
      await this.erasures.markHeld(tenantId, id, now);
      await this.audit.record({
        action: 'data_rights.erasure_held',
        tenantId,
        actorId: subjectId,
        resource: 'erasure',
        resourceId: id,
        occurredAt: now,
      });
    }
    return toErasureView(this.must(await this.erasures.findById(tenantId, id)));
  }

  /**
   * Return the current state of an existing request. A completed/held/dead request is returned as-is
   * (held stays held until the hold is lifted, FR-011; dead is operator-owned). A pending/processing/
   * failed request is re-accepted: the outbox relay re-drives fulfilment, so the view reflects state.
   */
  private async resumeExisting(_tenantId: string, row: ErasureRow): Promise<ErasureView> {
    return toErasureView(row);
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
