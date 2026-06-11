import { Inject, Injectable } from '@nestjs/common';
import type { AuditEvent, Prisma, PrismaClient } from '@repo/database';
import type { AuditEventInput } from '@repo/shared';
import { PRISMA } from '../database/database.module.js';

/** A Prisma client usable inside or outside a transaction. */
export type PrismaLike = PrismaClient | Prisma.TransactionClient;

/**
 * T018 — append-only-by-convention repository (research R10, recorded
 * Article XIV exception): exposes CREATE and READ only. No update/delete
 * code path exists anywhere for AuditEvent rows; database-level append-only
 * triggers + hash chaining arrive with feature 009.
 */
@Injectable()
export class AuditEventsRepository {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async create(
    event: AuditEventInput & { organizationId: string | null },
    tx?: PrismaLike,
  ): Promise<AuditEvent> {
    const client = tx ?? this.prisma;
    return client.auditEvent.create({
      data: {
        organizationId: event.organizationId,
        actorType: event.actorType,
        actorAccountId: event.actorAccountId ?? null,
        actorGuestId: event.actorGuestId ?? null,
        action: event.action,
        targetType: event.targetType ?? null,
        targetId: event.targetId ?? null,
        ...(event.oldValue !== undefined && event.oldValue !== null
          ? { oldValue: event.oldValue as Prisma.InputJsonValue }
          : {}),
        ...(event.newValue !== undefined && event.newValue !== null
          ? { newValue: event.newValue as Prisma.InputJsonValue }
          : {}),
        correlationId: event.correlationId,
      },
    });
  }

  /** Read-side helper for tests/diagnostics (org-scoped reads in US7 go through the tenant client). */
  async findByTarget(
    targetType: string,
    targetId: string,
  ): Promise<AuditEvent[]> {
    return this.prisma.auditEvent.findMany({
      where: { targetType, targetId },
      orderBy: { createdAt: 'desc' },
    });
  }
}
