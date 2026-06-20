import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@repo/database';
import type {
  DataPrincipalRightsRequest,
  DataPrincipalRightsTransition,
} from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { RightsRequestEvents } from '../audit/rights-request-events.js';
import { AppException } from '../common/app.exception.js';
import type { RequestActor } from '../common/request-actor.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { ErasureOrchestratorService } from '../erasure/erasure-orchestrator.service.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import {
  IDENTITY_VERIFICATION_PORT,
  type IdentityVerificationPort,
} from './identity-verification.port.js';
import type {
  CreateRightsRequestDto,
  ListRightsRequestsQueryDto,
  RightsRequestDetailDto,
  RightsRequestListDto,
  RightsRequestStatusValue,
  RightsRequestSummaryDto,
  RightsRequestTransitionDto,
} from './dto/rights-request.dto.js';

type RequestWithTransitions = DataPrincipalRightsRequest & {
  transitions: DataPrincipalRightsTransition[];
};

/**
 * Feature 021 — the data-principal rights lifecycle service (REQUEST-scoped, auto
 * tenant-scoped via TenantPrismaService, Article VII). Drives RECEIVED →
 * IDENTITY_VERIFIED → FULFILLED | REJECTED with an APPEND-ONLY transition ledger and a
 * PII-free audit event for every state change. Safety invariants:
 *   NO-FULFIL-BEFORE-VERIFY — fulfil() on a non-IDENTITY_VERIFIED request throws 409
 *     RIGHTS_REQUEST_NOT_VERIFIED, making NO erasure call and writing NO FULFILLED
 *     transition (default-deny, Article XII).
 *   IDEMPOTENT — every transition is keyed @@unique([requestId, toStatus]); a duplicate
 *     insert (P2002) is a no-op, and an ERASURE fulfilment replays the 020 orchestrator
 *     idempotently (keyed by the rights-request id).
 *   PII-FREE — audit payloads carry ids / requestType / subjectKey / status / method /
 *     rejectionReason only (never a name/email/contact).
 *
 * The erasure orchestrator (ErasureModule, @Global) is injected DIRECTLY — this module
 * never imports ErasureModule (no cycle).
 */
@Injectable()
export class RightsRequestService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly audit: AuditRecorder,
    @Inject(IDENTITY_VERIFICATION_PORT)
    private readonly identity: IdentityVerificationPort,
    private readonly erasure: ErasureOrchestratorService,
  ) {}

  // --- intake (US1) -----------------------------------------------------------

  async create(
    actor: RequestActor,
    dto: CreateRightsRequestDto,
  ): Promise<RightsRequestDetailDto> {
    const subjectKey = this.subjectKeyOf(
      dto.subjectType,
      dto.subjectAccountId,
      dto.subjectGuestId,
    );
    const now = new Date();
    const dueAt = new Date(
      now.getTime() + this.env.rightsRequestSlaDays * 86_400_000,
    );

    const created = await this.tenantPrisma.tenant.dataPrincipalRightsRequest.create(
      {
        data: {
          organizationId: this.tenantPrisma.organizationId,
          requestType: dto.requestType,
          status: 'RECEIVED',
          subjectType: dto.subjectType,
          subjectAccountId: dto.subjectAccountId ?? null,
          subjectGuestId: dto.subjectGuestId ?? null,
          subjectKey,
          subjectContactHint: dto.subjectContactHint ?? null,
          reason: dto.reason ?? null,
          dueAt,
          createdByAccountId: actor.accountId,
          correlationId: actor.correlationId,
        },
      },
    );

    await this.recordTransition({
      requestId: created.id,
      fromStatus: null,
      toStatus: 'RECEIVED',
      actorType: 'ACCOUNT',
      actorAccountId: actor.accountId,
      note: 'request received',
      correlationId: actor.correlationId,
    });
    await this.audit.record(
      RightsRequestEvents.received({
        organizationId: this.tenantPrisma.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        requestId: created.id,
        requestType: created.requestType,
        subjectKey,
        status: 'RECEIVED',
        correlationId: actor.correlationId,
      }),
    );

    return this.loadDetail(created.id);
  }

  // --- identity verification (US1) -------------------------------------------

  async verifyIdentity(
    actor: RequestActor,
    id: string,
  ): Promise<RightsRequestDetailDto> {
    const request = await this.loadOr404(id);
    if (request.status === 'IDENTITY_VERIFIED') {
      return this.loadDetail(id); // idempotent no-op (Article XII)
    }
    if (request.status !== 'RECEIVED') {
      throw this.invalidTransition(
        `Cannot verify identity of a ${request.status} request`,
      );
    }

    const verification = await this.identity.verify({
      organizationId: this.tenantPrisma.organizationId,
      requestId: request.id,
      subjectType: request.subjectType === 'GUEST' ? 'GUEST' : 'ACCOUNT',
      subjectKey: request.subjectKey,
      subjectContactHint: request.subjectContactHint,
      correlationId: actor.correlationId,
    });
    if (!verification.verified) {
      throw this.invalidTransition('Identity verification was not established');
    }

    // GUARDED flip RECEIVED → IDENTITY_VERIFIED (only a still-RECEIVED row transitions).
    const flipped = await this.tenantPrisma.tenant.dataPrincipalRightsRequest.updateMany(
      {
        where: { id, status: 'RECEIVED' },
        data: {
          status: 'IDENTITY_VERIFIED',
          identityVerifiedAt: new Date(),
          identityVerificationMethod: verification.method,
        },
      },
    );
    if (flipped.count !== 1) {
      return this.loadDetail(id); // raced — idempotent
    }

    await this.recordTransition({
      requestId: id,
      fromStatus: 'RECEIVED',
      toStatus: 'IDENTITY_VERIFIED',
      actorType: 'ACCOUNT',
      actorAccountId: actor.accountId,
      note: `verified (${verification.method})`,
      correlationId: actor.correlationId,
    });
    await this.audit.record(
      RightsRequestEvents.identityVerified({
        organizationId: this.tenantPrisma.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        requestId: id,
        requestType: request.requestType,
        subjectKey: request.subjectKey,
        status: 'IDENTITY_VERIFIED',
        method: verification.method,
        correlationId: actor.correlationId,
      }),
    );

    return this.loadDetail(id);
  }

  // --- fulfilment (US2) -------------------------------------------------------

  async fulfil(
    actor: RequestActor,
    id: string,
  ): Promise<RightsRequestDetailDto> {
    const request = await this.loadOr404(id);
    if (request.status === 'FULFILLED') {
      return this.loadDetail(id); // idempotent no-op
    }
    // NO-FULFIL-BEFORE-VERIFY: a request that is not IDENTITY_VERIFIED cannot be
    // fulfilled — NO erasure call, NO FULFILLED transition (default-deny, Article XII).
    if (request.status !== 'IDENTITY_VERIFIED') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'RIGHTS_REQUEST_NOT_VERIFIED',
        'A rights request must be IDENTITY_VERIFIED before it can be fulfilled',
      );
    }

    let erasureExecutionId: string | null = request.erasureExecutionId;
    if (request.requestType === 'ERASURE') {
      // Drive the 020 orchestrator keyed by THIS request id → idempotent replay.
      const result = await this.erasure.execute({
        organizationId: this.tenantPrisma.organizationId,
        requestId: request.id,
        subjectKey: request.subjectKey,
        subjectType: request.subjectType === 'GUEST' ? 'GUEST' : 'ACCOUNT',
        subjectAccountId: request.subjectAccountId,
        subjectGuestId: request.subjectGuestId,
        actorAccountId: actor.accountId,
        reason: request.reason,
        correlationId: actor.correlationId,
      });
      erasureExecutionId = result.executionId;
    }

    // GUARDED flip IDENTITY_VERIFIED → FULFILLED.
    const flipped = await this.tenantPrisma.tenant.dataPrincipalRightsRequest.updateMany(
      {
        where: { id, status: 'IDENTITY_VERIFIED' },
        data: {
          status: 'FULFILLED',
          fulfilledAt: new Date(),
          erasureExecutionId,
        },
      },
    );
    if (flipped.count !== 1) {
      return this.loadDetail(id); // raced — idempotent
    }

    await this.recordTransition({
      requestId: id,
      fromStatus: 'IDENTITY_VERIFIED',
      toStatus: 'FULFILLED',
      actorType: 'ACCOUNT',
      actorAccountId: actor.accountId,
      note:
        request.requestType === 'ERASURE'
          ? 'fulfilled via erasure orchestrator'
          : `fulfilled (${request.requestType.toLowerCase()} actioned manually)`,
      correlationId: actor.correlationId,
    });
    await this.audit.record(
      RightsRequestEvents.fulfilled({
        organizationId: this.tenantPrisma.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        requestId: id,
        requestType: request.requestType,
        subjectKey: request.subjectKey,
        status: 'FULFILLED',
        erasureExecutionId,
        correlationId: actor.correlationId,
      }),
    );

    return this.loadDetail(id);
  }

  // --- rejection (US2) --------------------------------------------------------

  async reject(
    actor: RequestActor,
    id: string,
    reason: string,
  ): Promise<RightsRequestDetailDto> {
    const request = await this.loadOr404(id);
    if (request.status === 'REJECTED') {
      return this.loadDetail(id); // idempotent no-op
    }
    if (request.status === 'FULFILLED') {
      throw this.invalidTransition('A fulfilled request cannot be rejected');
    }

    const flipped = await this.tenantPrisma.tenant.dataPrincipalRightsRequest.updateMany(
      {
        where: { id, status: { in: ['RECEIVED', 'IDENTITY_VERIFIED'] } },
        data: {
          status: 'REJECTED',
          rejectedAt: new Date(),
          rejectionReason: reason,
        },
      },
    );
    if (flipped.count !== 1) {
      return this.loadDetail(id); // raced — idempotent
    }

    await this.recordTransition({
      requestId: id,
      fromStatus: request.status,
      toStatus: 'REJECTED',
      actorType: 'ACCOUNT',
      actorAccountId: actor.accountId,
      note: 'rejected',
      correlationId: actor.correlationId,
    });
    await this.audit.record(
      RightsRequestEvents.rejected({
        organizationId: this.tenantPrisma.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        requestId: id,
        requestType: request.requestType,
        subjectKey: request.subjectKey,
        status: 'REJECTED',
        rejectionReason: reason,
        correlationId: actor.correlationId,
      }),
    );

    return this.loadDetail(id);
  }

  // --- reads (US3) ------------------------------------------------------------

  async list(query: ListRightsRequestsQueryDto): Promise<RightsRequestListDto> {
    const where: Prisma.DataPrincipalRightsRequestWhereInput = {
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.requestType !== undefined ? { requestType: query.requestType } : {}),
      ...(query.subjectKey !== undefined ? { subjectKey: query.subjectKey } : {}),
    };
    const rows = await this.tenantPrisma.tenant.dataPrincipalRightsRequest.findMany({
      where,
      orderBy: { createdAt: 'desc' },
    });
    const now = new Date();
    return { items: rows.map((row) => this.toSummary(row, now)) };
  }

  async get(id: string): Promise<RightsRequestDetailDto> {
    await this.loadOr404(id);
    return this.loadDetail(id);
  }

  // --- helpers ----------------------------------------------------------------

  private async recordTransition(input: {
    requestId: string;
    fromStatus: RightsRequestStatusValue | null;
    toStatus: RightsRequestStatusValue;
    actorType: 'ACCOUNT' | 'SYSTEM';
    actorAccountId: string | null;
    note: string | null;
    correlationId: string;
  }): Promise<void> {
    try {
      await this.tenantPrisma.tenant.dataPrincipalRightsTransition.create({
        data: {
          organizationId: this.tenantPrisma.organizationId,
          requestId: input.requestId,
          fromStatus: input.fromStatus,
          toStatus: input.toStatus,
          actorType: input.actorType,
          actorAccountId: input.actorAccountId,
          note: input.note,
          correlationId: input.correlationId,
        },
      });
    } catch (error) {
      // @@unique([requestId, toStatus]) — a duplicate transition is an idempotent no-op.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return;
      }
      throw error;
    }
  }

  private async loadOr404(id: string): Promise<RequestWithTransitions> {
    const row = await this.tenantPrisma.tenant.dataPrincipalRightsRequest.findUnique({
      where: { id },
      include: { transitions: { orderBy: { createdAt: 'asc' } } },
    });
    if (row === null) throw this.notFound();
    return row;
  }

  private async loadDetail(id: string): Promise<RightsRequestDetailDto> {
    const row = await this.loadOr404(id);
    return this.toDetail(row, new Date());
  }

  private toSummary(
    row: DataPrincipalRightsRequest,
    now: Date,
  ): RightsRequestSummaryDto {
    return {
      id: row.id,
      requestType: row.requestType,
      status: row.status,
      subjectType: row.subjectType === 'GUEST' ? 'GUEST' : 'ACCOUNT',
      subjectKey: row.subjectKey,
      dueAt: row.dueAt.toISOString(),
      overdue: this.isOverdue(row, now),
      createdAt: row.createdAt.toISOString(),
    };
  }

  private toDetail(
    row: RequestWithTransitions,
    now: Date,
  ): RightsRequestDetailDto {
    return {
      id: row.id,
      requestType: row.requestType,
      status: row.status,
      subjectType: row.subjectType === 'GUEST' ? 'GUEST' : 'ACCOUNT',
      subjectAccountId: row.subjectAccountId,
      subjectGuestId: row.subjectGuestId,
      subjectKey: row.subjectKey,
      subjectContactHint: row.subjectContactHint,
      reason: row.reason,
      identityVerifiedAt: row.identityVerifiedAt?.toISOString() ?? null,
      identityVerificationMethod: row.identityVerificationMethod,
      dueAt: row.dueAt.toISOString(),
      overdue: this.isOverdue(row, now),
      fulfilledAt: row.fulfilledAt?.toISOString() ?? null,
      rejectedAt: row.rejectedAt?.toISOString() ?? null,
      rejectionReason: row.rejectionReason,
      erasureExecutionId: row.erasureExecutionId,
      createdAt: row.createdAt.toISOString(),
      transitions: row.transitions
        .slice()
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map((t) => this.toTransition(t)),
    };
  }

  private toTransition(
    t: DataPrincipalRightsTransition,
  ): RightsRequestTransitionDto {
    return {
      id: t.id,
      fromStatus: t.fromStatus,
      toStatus: t.toStatus,
      actorType: t.actorType === 'SYSTEM' ? 'SYSTEM' : 'ACCOUNT',
      note: t.note,
      createdAt: t.createdAt.toISOString(),
    };
  }

  /** Overdue = past the SLA deadline AND still non-terminal (RECEIVED | IDENTITY_VERIFIED). */
  private isOverdue(row: DataPrincipalRightsRequest, now: Date): boolean {
    const nonTerminal =
      row.status === 'RECEIVED' || row.status === 'IDENTITY_VERIFIED';
    return nonTerminal && row.dueAt.getTime() <= now.getTime();
  }

  private subjectKeyOf(
    subjectType: 'ACCOUNT' | 'GUEST',
    accountId: string | undefined,
    guestId: string | undefined,
  ): string {
    if (subjectType === 'ACCOUNT') {
      if (accountId === undefined) {
        throw this.invalidSubject(
          'subjectAccountId is required when subjectType=ACCOUNT',
        );
      }
      return `acct:${accountId}`;
    }
    if (guestId === undefined) {
      throw this.invalidSubject(
        'subjectGuestId is required when subjectType=GUEST',
      );
    }
    return `guest:${guestId}`;
  }

  private invalidSubject(message: string): AppException {
    return new AppException(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'VALIDATION_FAILED',
      message,
    );
  }

  private invalidTransition(message: string): AppException {
    return new AppException(
      HttpStatus.CONFLICT,
      'RIGHTS_REQUEST_NOT_VERIFIED',
      message,
    );
  }

  private notFound(): AppException {
    return new AppException(
      HttpStatus.NOT_FOUND,
      'RIGHTS_REQUEST_NOT_FOUND',
      'Data-principal rights request not found',
    );
  }
}
