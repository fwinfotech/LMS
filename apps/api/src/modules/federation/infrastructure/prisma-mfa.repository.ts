import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';
import type { DomainEvent } from '@repo/shared-kernel';

import type { MfaEnrollmentRecord, MfaRepository } from '../domain/ports';

const db = () => getClient('primary');

const toEvent = (e: {
  name: string;
  tenantId: string;
  payload: Record<string, unknown>;
  occurredAt: Date;
}): DomainEvent => ({
  name: e.name,
  occurredAt: e.occurredAt,
  tenantId: e.tenantId,
  payload: e.payload,
});

/**
 * Prisma MFA repository (040, Art. XII/XIV). At-most-one enrollment per account via the
 * `(tenantId, accountId)` unique (P2002 → false); recovery codes batch-inserted under a `generationId`,
 * with regeneration deleting all prior codes; the single-use recovery-code claim via a guarded
 * `updateMany` (`usedAt: null`, latest generation) so a spent code can never succeed again. MFA/recovery
 * events appended to the 003 outbox in the write tx. TOTP seeds are stored only as sealed bytes (FR-017).
 */
@Injectable()
export class PrismaMfaRepository implements MfaRepository {
  async createPending(input: {
    id: string;
    tenantId: string;
    accountId: string;
    secretCiphertext: Buffer;
    createdAt: Date;
  }): Promise<boolean> {
    try {
      await db().mfaEnrollment.create({
        data: {
          id: input.id,
          tenantId: input.tenantId,
          accountId: input.accountId,
          secretCiphertext: new Uint8Array(input.secretCiphertext),
          createdAt: input.createdAt,
          updatedAt: input.createdAt,
        },
      });
      return true;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return false;
      throw e;
    }
  }

  async findEnrollment(tenantId: string, accountId: string): Promise<MfaEnrollmentRecord | null> {
    const row = await db().mfaEnrollment.findUnique({
      where: { tenantId_accountId: { tenantId, accountId } },
    });
    return row
      ? {
          id: row.id,
          secretCiphertext: Buffer.from(row.secretCiphertext),
          confirmedAt: row.confirmedAt,
        }
      : null;
  }

  async confirm(
    tenantId: string,
    accountId: string,
    now: Date,
    event: { name: string; tenantId: string; payload: Record<string, unknown>; occurredAt: Date },
  ): Promise<void> {
    await db().$transaction(async (tx) => {
      await tx.mfaEnrollment.update({
        where: { tenantId_accountId: { tenantId, accountId } },
        data: { confirmedAt: now, updatedAt: now },
      });
      await appendToOutbox(tx, toEvent(event), {
        aggregateType: 'MfaEnrollment',
        aggregateId: accountId,
        tenantId,
      });
    });
  }

  async removeEnrollment(
    tenantId: string,
    accountId: string,
    event: { name: string; tenantId: string; payload: Record<string, unknown>; occurredAt: Date },
  ): Promise<void> {
    await db().$transaction(async (tx) => {
      await tx.recoveryCode.deleteMany({ where: { tenantId, accountId } });
      await tx.mfaEnrollment.deleteMany({ where: { tenantId, accountId } });
      await appendToOutbox(tx, toEvent(event), {
        aggregateType: 'MfaEnrollment',
        aggregateId: accountId,
        tenantId,
      });
    });
  }

  async replaceRecoveryCodes(input: {
    tenantId: string;
    accountId: string;
    generationId: string;
    hashes: readonly string[];
    event: { name: string; tenantId: string; payload: Record<string, unknown>; occurredAt: Date };
  }): Promise<void> {
    await db().$transaction(async (tx) => {
      // Invalidate every prior batch by deleting the old codes (regeneration, FR-010).
      await tx.recoveryCode.deleteMany({
        where: { tenantId: input.tenantId, accountId: input.accountId },
      });
      await tx.recoveryCode.createMany({
        data: input.hashes.map((codeHash) => ({
          tenantId: input.tenantId,
          accountId: input.accountId,
          codeHash,
          generationId: input.generationId,
        })),
      });
      await appendToOutbox(tx, toEvent(input.event), {
        aggregateType: 'MfaEnrollment',
        aggregateId: input.accountId,
        tenantId: input.tenantId,
      });
    });
  }

  async remainingRecoveryCodes(tenantId: string, accountId: string): Promise<number> {
    const latest = await this.latestGeneration(tenantId, accountId);
    if (latest === null) return 0;
    return db().recoveryCode.count({
      where: { tenantId, accountId, generationId: latest, usedAt: null },
    });
  }

  async claimRecoveryCode(
    tenantId: string,
    accountId: string,
    codeHash: string,
    now: Date,
    event: { name: string; tenantId: string; payload: Record<string, unknown>; occurredAt: Date },
  ): Promise<boolean> {
    const latest = await this.latestGeneration(tenantId, accountId);
    if (latest === null) return false;
    return db().$transaction(async (tx) => {
      // Guarded single-use claim: only an unused code in the CURRENT generation is claimable.
      const claimed = await tx.recoveryCode.updateMany({
        where: { tenantId, accountId, codeHash, generationId: latest, usedAt: null },
        data: { usedAt: now },
      });
      if (claimed.count === 0) return false;
      await appendToOutbox(tx, toEvent(event), {
        aggregateType: 'MfaEnrollment',
        aggregateId: accountId,
        tenantId,
      });
      return true;
    });
  }

  /** The generationId of the latest recovery-code batch (any code from it), or null when none exist. */
  private async latestGeneration(tenantId: string, accountId: string): Promise<string | null> {
    const row = await db().recoveryCode.findFirst({
      where: { tenantId, accountId },
      orderBy: { id: 'desc' }, // uuid(7) is time-ordered, so the newest batch sorts last
      select: { generationId: true },
    });
    return row?.generationId ?? null;
  }
}
