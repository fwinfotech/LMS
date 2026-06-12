import { Inject, Injectable } from '@nestjs/common';
import type { AuditEvent, PrismaClient } from '@repo/database';
import {
  ACCOUNT_CHAIN_KEY,
  AUDIT_CHAIN_GENESIS,
  computeAuditHash,
  type AuditChainVerificationResult,
} from '@repo/shared';
import { PRISMA } from '../database/database.module.js';
import { AuditRecorder } from './audit-recorder.service.js';

/** The bounded keyset-page size for the re-walk (a fixed working set, R-H). */
const WALK_PAGE = 500;

export interface VerifyOptions {
  /** Bound the re-walk to a `createdAt` window (still anchored to the prior hash). */
  from?: Date | undefined;
  to?: Date | undefined;
}

/**
 * T015 (feature 009) — the chain-verification routine (FR-010..FR-012). A
 * bounded, streamed re-walk of a chain that recomputes each event's hash from
 * its canonical content + the prior hash and reports the chain INTACT or BROKEN
 * at the FIRST mismatched sequence (with the reason). A detected break is itself
 * RECORDED through the {@link AuditRecorder} (the one place the system writes as
 * a side effect of a read) so the finding is surfaced, never swallowed (FR-011).
 */
@Injectable()
export class AuditChainService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly recorder: AuditRecorder,
  ) {}

  /**
   * Re-walks the chain for `chainKey` (an organization id, or the
   * `__account__` partition) in `sequence` order, bounded by keyset paging.
   * Returns the verification result; records a `system` finding when broken.
   */
  async verify(
    chainKey: string,
    options: VerifyOptions = {},
  ): Promise<AuditChainVerificationResult> {
    const organizationId =
      chainKey === ACCOUNT_CHAIN_KEY ? null : chainKey;
    const checkedAt = new Date();

    const result = await this.walk(chainKey, organizationId, options, checkedAt);

    if (!result.intact) {
      await this.recordBreak(organizationId, result);
    } else {
      await this.recordRan(organizationId, result);
    }

    return result;
  }

  /** The bounded re-walk; never loads the whole chain into memory. */
  private async walk(
    chainKey: string,
    organizationId: string | null,
    options: VerifyOptions,
    checkedAt: Date,
  ): Promise<AuditChainVerificationResult> {
    const orgWhere =
      organizationId === null
        ? { organizationId: null }
        : { organizationId };
    const rangeWhere =
      options.from !== undefined || options.to !== undefined
        ? {
            createdAt: {
              ...(options.from !== undefined ? { gte: options.from } : {}),
              ...(options.to !== undefined ? { lte: options.to } : {}),
            },
          }
        : {};

    let cursorSequence = 0; // keyset cursor on `sequence`
    let expectedSequence: number | null = null; // contiguity check
    let priorHash = AUDIT_CHAIN_GENESIS; // the running prior hash
    let lastVerifiedSequence = 0;

    for (;;) {
      const page: AuditEvent[] = await this.prisma.auditEvent.findMany({
        where: { ...orgWhere, ...rangeWhere, sequence: { gt: cursorSequence } },
        orderBy: { sequence: 'asc' },
        take: WALK_PAGE,
      });
      if (page.length === 0) break;

      for (const row of page) {
        // When bounding to a window, the first row anchors expectedSequence to
        // its own sequence (the prior committed hash is its stored prevHash).
        if (expectedSequence === null) {
          expectedSequence = row.sequence;
          priorHash =
            row.sequence === 1 ? AUDIT_CHAIN_GENESIS : row.prevHash;
        }

        if (row.sequence !== expectedSequence) {
          return this.broken(
            organizationId,
            row.sequence > expectedSequence ? expectedSequence : row.sequence,
            'SEQUENCE_GAP',
            lastVerifiedSequence,
            checkedAt,
          );
        }

        if (row.prevHash !== priorHash) {
          return this.broken(
            organizationId,
            row.sequence,
            'PREV_HASH_MISMATCH',
            lastVerifiedSequence,
            checkedAt,
          );
        }

        const recomputed = computeAuditHash(
          {
            organizationId: row.organizationId,
            actorType: row.actorType,
            actorAccountId: row.actorAccountId,
            actorGuestId: row.actorGuestId,
            action: row.action,
            targetType: row.targetType,
            targetId: row.targetId,
            oldValue: row.oldValue as Record<string, unknown> | null,
            newValue: row.newValue as Record<string, unknown> | null,
            correlationId: row.correlationId,
            createdAt: row.createdAt.toISOString(),
            sequence: row.sequence,
            prevHash: row.prevHash,
          },
          row.prevHash,
        );
        if (recomputed !== row.hash) {
          return this.broken(
            organizationId,
            row.sequence,
            'HASH_MISMATCH',
            lastVerifiedSequence,
            checkedAt,
          );
        }

        lastVerifiedSequence = row.sequence;
        priorHash = row.hash;
        expectedSequence = row.sequence + 1;
        cursorSequence = row.sequence;
      }

      if (page.length < WALK_PAGE) break;
    }

    return {
      chainScope: 'ORGANIZATION',
      organizationId,
      intact: true,
      lastVerifiedSequence,
      checkedAt: checkedAt.toISOString(),
    };
  }

  private broken(
    organizationId: string | null,
    brokenAtSequence: number,
    reason: AuditChainVerificationResult['reason'],
    lastVerifiedSequence: number,
    checkedAt: Date,
  ): AuditChainVerificationResult {
    return {
      chainScope: 'ORGANIZATION',
      organizationId,
      intact: false,
      brokenAtSequence,
      ...(reason !== undefined ? { reason } : {}),
      lastVerifiedSequence,
      checkedAt: checkedAt.toISOString(),
    };
  }

  /** Records the detected tamper (org + break sequence + when), FR-011. */
  private async recordBreak(
    organizationId: string | null,
    result: AuditChainVerificationResult,
  ): Promise<void> {
    await this.recorder.record({
      organizationId,
      actorType: 'SYSTEM',
      action: 'audit.chain_break_detected',
      targetType: 'AuditChain',
      targetId: organizationId ?? ACCOUNT_CHAIN_KEY,
      newValue: {
        brokenAtSequence: result.brokenAtSequence ?? null,
        reason: result.reason ?? null,
        lastVerifiedSequence: result.lastVerifiedSequence,
        checkedAt: result.checkedAt,
      },
      correlationId: `audit-verify-${result.checkedAt}`,
    });
  }

  /** Records that verification ran intact (lightweight evidence trail). */
  private async recordRan(
    organizationId: string | null,
    result: AuditChainVerificationResult,
  ): Promise<void> {
    await this.recorder.record({
      organizationId,
      actorType: 'SYSTEM',
      action: 'audit.verification_ran',
      targetType: 'AuditChain',
      targetId: organizationId ?? ACCOUNT_CHAIN_KEY,
      newValue: {
        intact: true,
        lastVerifiedSequence: result.lastVerifiedSequence,
        checkedAt: result.checkedAt,
      },
      correlationId: `audit-verify-${result.checkedAt}`,
    });
  }
}
