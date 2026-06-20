import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type {
  DeadLetterSource,
  Page,
  PageParams,
  ParkedDeliverySource,
  RecoverableRequestSource,
} from '../domain/ports';
import {
  type DeadLetterEntry,
  mapRequestState,
  type ParkedDelivery,
  type RecoverableRequest,
} from '../domain/recovery';

const db = () => getClient('primary');

/** Opaque numeric-offset cursor (base64). Parked work is exceptional/low-volume so offset paging is fine. */
const decodeCursor = (cursor: string | undefined): number => {
  if (!cursor) return 0;
  const n = Number.parseInt(Buffer.from(cursor, 'base64url').toString('utf8'), 10);
  return Number.isInteger(n) && n >= 0 ? n : 0;
};
const encodeCursor = (offset: number): string =>
  Buffer.from(String(offset), 'utf8').toString('base64url');

const clampLimit = (limit: number): number => Math.min(Math.max(limit, 1), 100);

/** Dead-letter source over `OutboxEvent` rows `status='dead'` (FR-001). Tenant-filtered, payload-free. */
@Injectable()
export class PrismaDeadLetterSource implements DeadLetterSource {
  async list(
    tenantId: string,
    params: PageParams,
    opts: { resolved: boolean },
  ): Promise<Page<DeadLetterEntry>> {
    const offset = decodeCursor(params.cursor);
    const take = clampLimit(params.limit);
    // The set of terminally-resolved source ids for this tenant — used to flag/exclude in the active list.
    const resolvedRows = await db().recoveryResolution.findMany({
      where: { tenantId, sourceKind: 'outbox_event' },
      select: { sourceId: true },
    });
    const resolvedSet = new Set(resolvedRows.map((r) => r.sourceId));

    const rows = await db().outboxEvent.findMany({
      where: { tenantId, status: 'dead' },
      orderBy: { availableAt: 'asc' },
      skip: offset,
      take: take + 1,
    });
    const filtered = opts.resolved ? rows : rows.filter((r) => !resolvedSet.has(r.id));
    const window = filtered.slice(0, take);
    const items: DeadLetterEntry[] = window.map((r) => ({
      id: r.id,
      kind: 'event',
      type: r.eventType,
      aggregateRef: `${r.aggregateType}:${r.aggregateId}`,
      attempts: r.attempts,
      lastError: r.lastError,
      parkedSince: r.occurredAt.toISOString(),
      unresolvable: resolvedSet.has(r.id),
    }));
    const nextCursor = filtered.length > take ? encodeCursor(offset + take) : null;
    return { items, nextCursor };
  }

  async findDeadById(
    tenantId: string,
    id: string,
  ): Promise<{ id: string; aggregateType: string; aggregateId: string } | null> {
    const row = await db().outboxEvent.findFirst({
      where: { id, tenantId, status: 'dead' },
      select: { id: true, aggregateType: true, aggregateId: true },
    });
    return row ?? null;
  }
}

/** Parked-delivery source over `WebhookDelivery` rows `status='dead'` (FR-005). NEVER selects payload or
 *  signature — those ride untouched on re-send and must not surface (FR-006/007, SC-003). */
@Injectable()
export class PrismaParkedDeliverySource implements ParkedDeliverySource {
  async list(
    tenantId: string,
    params: PageParams,
    opts: { endpointId?: string },
  ): Promise<Page<ParkedDelivery>> {
    const offset = decodeCursor(params.cursor);
    const take = clampLimit(params.limit);
    const rows = await db().webhookDelivery.findMany({
      where: {
        tenantId,
        status: 'dead',
        ...(opts.endpointId ? { endpointId: opts.endpointId } : {}),
      },
      orderBy: { createdAt: 'asc' },
      skip: offset,
      take: take + 1,
      // Explicit select that OMITS payload + signature (Art. V — no secret/PII in a read model).
      select: {
        id: true,
        endpointId: true,
        eventType: true,
        attempts: true,
        lastError: true,
        createdAt: true,
      },
    });
    const window = rows.slice(0, take);
    const items: ParkedDelivery[] = window.map((r) => ({
      id: r.id,
      endpointId: r.endpointId,
      eventType: r.eventType,
      attempts: r.attempts,
      lastError: r.lastError,
      parkedSince: r.createdAt.toISOString(),
    }));
    const nextCursor = rows.length > take ? encodeCursor(offset + take) : null;
    return { items, nextCursor };
  }

  async findDeadById(
    tenantId: string,
    id: string,
  ): Promise<{ id: string; endpointId: string } | null> {
    const row = await db().webhookDelivery.findFirst({
      where: { id, tenantId, status: 'dead' },
      select: { id: true, endpointId: true },
    });
    return row ?? null;
  }
}

/** Recoverable-request source over export + erasure requests with mapped state (FR-008). */
@Injectable()
export class PrismaRecoverableRequestSource implements RecoverableRequestSource {
  async list(
    tenantId: string,
    params: PageParams,
    opts: { kind?: 'export' | 'erasure'; state?: string },
  ): Promise<Page<RecoverableRequest>> {
    const offset = decodeCursor(params.cursor);
    const take = clampLimit(params.limit);

    // Merge both request kinds into one state-mapped, time-ordered list. Parked work is low-volume so a
    // bounded over-fetch + in-memory merge is sufficient and keeps the mapping in one place.
    const wantExport = opts.kind === undefined || opts.kind === 'export';
    const wantErasure = opts.kind === undefined || opts.kind === 'erasure';
    const fetch = offset + take + 1;

    const exports = wantExport
      ? await db().dataExportRequest.findMany({
          where: { tenantId },
          orderBy: { requestedAt: 'desc' },
          take: fetch,
          select: {
            id: true,
            subjectId: true,
            status: true,
            requestedAt: true,
            completedAt: true,
          },
        })
      : [];
    const erasures = wantErasure
      ? await db().erasureRequest.findMany({
          where: { tenantId },
          orderBy: { requestedAt: 'desc' },
          take: fetch,
          select: {
            id: true,
            subjectId: true,
            status: true,
            requestedAt: true,
            completedAt: true,
          },
        })
      : [];

    const merged: RecoverableRequest[] = [
      ...exports.map((r) => ({
        id: r.id,
        kind: 'export' as const,
        subjectId: r.subjectId,
        state: mapRequestState(r.status),
        requestedAt: r.requestedAt.toISOString(),
        completedAt: r.completedAt?.toISOString() ?? null,
      })),
      ...erasures.map((r) => ({
        id: r.id,
        kind: 'erasure' as const,
        subjectId: r.subjectId,
        state: mapRequestState(r.status),
        requestedAt: r.requestedAt.toISOString(),
        completedAt: r.completedAt?.toISOString() ?? null,
      })),
    ]
      .filter((r) => (opts.state ? r.state === opts.state : true))
      .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));

    const window = merged.slice(offset, offset + take);
    const nextCursor = merged.length > offset + take ? encodeCursor(offset + take) : null;
    return { items: window, nextCursor };
  }

  async findById(
    tenantId: string,
    id: string,
  ): Promise<{ id: string; kind: 'export' | 'erasure'; subjectId: string; status: string } | null> {
    const exp = await db().dataExportRequest.findFirst({
      where: { id, tenantId },
      select: { id: true, subjectId: true, status: true },
    });
    if (exp) return { id: exp.id, kind: 'export', subjectId: exp.subjectId, status: exp.status };
    const era = await db().erasureRequest.findFirst({
      where: { id, tenantId },
      select: { id: true, subjectId: true, status: true },
    });
    if (era) return { id: era.id, kind: 'erasure', subjectId: era.subjectId, status: era.status };
    return null;
  }
}
