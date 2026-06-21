import { Inject, Injectable } from '@nestjs/common';
import type { AuditEvent, Prisma, PrismaClient } from '@repo/database';
import {
  ACCOUNT_CHAIN_KEY,
  AUDIT_CHAIN_GENESIS,
  computeAuditHash,
  type AuditEventInput,
} from '@repo/shared';
import { PRISMA } from '../database/database.module.js';

/** A Prisma client usable inside or outside a transaction. */
export type PrismaLike = PrismaClient | Prisma.TransactionClient;

/** The minimal head row read/advanced under the per-chain advisory lock. */
interface ChainHeadRow {
  lastSequence: number;
  lastHash: string;
}

/**
 * T012 (feature 009) — the in-place upgrade of the append-only-by-convention
 * repository. It now assigns the per-organization hash-chain fields
 * (`sequence`/`prevHash`/`hash`) on every append, serialized per chain by a
 * Postgres advisory lock taken INSIDE the caller's transaction so concurrent
 * writers cannot fork the chain. It remains CREATE + READ only — NO update or
 * delete code path exists anywhere for AuditEvent rows (FR-007); the DB triggers
 * enforce that structurally too.
 */
@Injectable()
export class AuditEventsRepository {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  /**
   * Appends an event with its chain fields assigned. Wraps the work in a
   * transaction (or joins the caller's `tx`) so the advisory lock, the head
   * read, the insert, and the head advance are atomic: a rollback leaves no
   * event AND no head advance — no gap (FR-005).
   */
  async create(
    event: AuditEventInput & { organizationId: string | null },
    tx?: PrismaLike,
  ): Promise<AuditEvent> {
    if (tx !== undefined) {
      return this.appendChained(event, tx);
    }
    return this.prisma.$transaction((client) =>
      this.appendChained(event, client),
    );
  }

  /** The chained append, executed inside a transaction (`client`). */
  private async appendChained(
    event: AuditEventInput & { organizationId: string | null },
    client: PrismaLike,
  ): Promise<AuditEvent> {
    const chainKey = event.organizationId ?? ACCOUNT_CHAIN_KEY;

    // Serialize appends for THIS chain only — the lock is released
    // automatically at txn commit/rollback (xact-scoped). Different chains
    // (orgs) never contend; the key is hashed to a 32-bit advisory-lock id.
    await client.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${chainKey}))`;

    // O(1) tail: read-or-default the head under the lock.
    const head = await this.readHead(client, chainKey);
    const sequence = head.lastSequence + 1;
    const prevHash = head.lastHash;

    const createdAt = new Date();
    const hash = computeAuditHash(
      {
        organizationId: event.organizationId,
        actorType: event.actorType,
        actorAccountId: event.actorAccountId ?? null,
        actorGuestId: event.actorGuestId ?? null,
        action: event.action,
        targetType: event.targetType ?? null,
        targetId: event.targetId ?? null,
        oldValue: event.oldValue ?? null,
        newValue: event.newValue ?? null,
        correlationId: event.correlationId,
        createdAt: createdAt.toISOString(),
        sequence,
        prevHash,
      },
      prevHash,
    );

    const created = await client.auditEvent.create({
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
        createdAt,
        sequence,
        prevHash,
        hash,
      },
    });

    // Advance the head (the next event's prevHash + sequence) atomically.
    await client.auditChainHead.upsert({
      where: { chainKey },
      create: { chainKey, lastSequence: sequence, lastHash: hash },
      update: { lastSequence: sequence, lastHash: hash },
    });

    return created;
  }

  /** Reads the chain head, or the genesis default when the chain is fresh. */
  private async readHead(
    client: PrismaLike,
    chainKey: string,
  ): Promise<ChainHeadRow> {
    const head = await client.auditChainHead.findUnique({
      where: { chainKey },
      select: { lastSequence: true, lastHash: true },
    });
    return head ?? { lastSequence: 0, lastHash: AUDIT_CHAIN_GENESIS };
  }

  /** Read-side helper for tests/diagnostics (org-scoped reads go through the tenant client). */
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
