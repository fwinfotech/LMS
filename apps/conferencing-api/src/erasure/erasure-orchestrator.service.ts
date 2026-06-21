import { Inject, Injectable, Logger } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';

import { PRISMA } from '../database/database.module.js';
import type { ErasureSubject } from './subject-eraser.js';
import { SubjectErasureRegistry } from './subject-erasure.registry.js';

/** The resolved erasure command (what `routeErasure` hands the engine). */
export interface ErasureExecuteInput {
  readonly organizationId: string;
  readonly requestId: string;
  readonly subjectKey: string;
  readonly subjectType: 'ACCOUNT' | 'GUEST';
  readonly subjectAccountId: string | null;
  readonly subjectGuestId: string | null;
  readonly actorAccountId: string;
  readonly reason: string | null;
  readonly correlationId: string;
}

export interface ErasureExecuteResult {
  readonly executionId: string;
  readonly status: 'EXECUTED' | 'PARTIAL' | 'NOOP';
  readonly idempotentReplay: boolean;
}

/**
 * Feature 020 — the DPDP s.12 executor. Replaces the no-op `RecordOnlyErasureAdapter`
 * binding: runs every registered {@link SubjectEraser} for the subject, FAIL-ISOLATED
 * (one domain throwing never aborts the others → PARTIAL, audited, surfaced for retry),
 * and records an append-only `ErasureExecution` + per-domain `ErasureItem` ledger
 * (PII-FREE). Idempotent per `(organizationId, requestId)` (Article XII): a retry
 * returns the prior execution and re-runs nothing. The append-only audit + consent
 * rows for the subject are NEVER deleted — erasure pseudonymizes the mutable PII and
 * retains the records as pseudonymous references (Article XIV).
 */
@Injectable()
export class ErasureOrchestratorService {
  private readonly logger = new Logger(ErasureOrchestratorService.name);

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly registry: SubjectErasureRegistry,
  ) {}

  async execute(input: ErasureExecuteInput): Promise<ErasureExecuteResult> {
    // Idempotency (common retry path): a prior execution short-circuits — re-run nothing.
    const prior = await this.prisma.erasureExecution.findUnique({
      where: {
        organizationId_requestId: {
          organizationId: input.organizationId,
          requestId: input.requestId,
        },
      },
    });
    if (prior !== null) {
      return {
        executionId: prior.id,
        status: prior.status,
        idempotentReplay: true,
      };
    }

    const subject: ErasureSubject = {
      organizationId: input.organizationId,
      subjectType: input.subjectType,
      subjectAccountId: input.subjectAccountId,
      subjectGuestId: input.subjectGuestId,
      subjectKey: input.subjectKey,
      actorAccountId: input.actorAccountId,
      correlationId: input.correlationId,
    };

    const startedAt = new Date();
    const items: {
      domain: 'ACCOUNT' | 'GUEST' | 'CHAT' | 'RECORDING' | 'FILE' | 'ATTENDANCE';
      action: 'PSEUDONYMIZED' | 'TOMBSTONED' | 'DELETED' | 'NONE' | 'FAILED';
      affectedCount: number;
      detail: string | null;
    }[] = [];
    let anyFailed = false;
    let anyEffect = false;

    for (const eraser of this.registry.list()) {
      try {
        const result = await eraser.erase(subject);
        items.push({
          domain: eraser.domain,
          action: result.action,
          affectedCount: result.affectedCount,
          detail: result.detail ?? null,
        });
        if (result.action !== 'NONE' && result.affectedCount > 0) anyEffect = true;
      } catch (error: unknown) {
        anyFailed = true;
        items.push({
          domain: eraser.domain,
          action: 'FAILED',
          affectedCount: 0,
          // PII-FREE: the error CLASS only, never its message (which may carry data).
          detail: error instanceof Error ? error.name : 'Error',
        });
        this.logger.error(
          `erasure domain ${eraser.domain} FAILED for subject=${input.subjectKey} corr=${input.correlationId}`,
        );
      }
    }

    const status: 'EXECUTED' | 'PARTIAL' | 'NOOP' = anyFailed
      ? 'PARTIAL'
      : anyEffect
        ? 'EXECUTED'
        : 'NOOP';
    const completedAt = new Date();

    try {
      const execution = await this.prisma.erasureExecution.create({
        data: {
          organizationId: input.organizationId,
          requestId: input.requestId,
          subjectKey: input.subjectKey,
          subjectType: input.subjectType,
          subjectAccountId: input.subjectAccountId,
          subjectGuestId: input.subjectGuestId,
          reason: input.reason,
          status,
          startedAt,
          completedAt,
          correlationId: input.correlationId,
          items: { create: items },
        },
      });
      return { executionId: execution.id, status, idempotentReplay: false };
    } catch (error: unknown) {
      // Concurrent race on the (org, requestId) unique — treat as idempotent replay.
      if (
        typeof error === 'object' &&
        error !== null &&
        (error as { code?: unknown }).code === 'P2002'
      ) {
        const existing = await this.prisma.erasureExecution.findUniqueOrThrow({
          where: {
            organizationId_requestId: {
              organizationId: input.organizationId,
              requestId: input.requestId,
            },
          },
        });
        return {
          executionId: existing.id,
          status: existing.status,
          idempotentReplay: true,
        };
      }
      throw error;
    }
  }
}
