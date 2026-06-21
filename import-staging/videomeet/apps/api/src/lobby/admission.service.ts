import { HttpStatus, Inject, Injectable, Scope } from '@nestjs/common';
import type {
  LobbyArrival,
  LobbyArrivalFlag,
  PrismaClient,
} from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { LobbyEvents, type LobbyActor } from '../audit/lobby-events.js';
import { AppException } from '../common/app.exception.js';
import type { RequestActor } from '../common/request-actor.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import {
  INTAKE_SUMMARY_PORT,
  type IntakeSummaryPort,
} from './intake-summary.port.js';
import {
  LOBBY_REALTIME_PORT,
  type LobbyRealtimePort,
} from './lobby-realtime.port.js';
import { PolicyService } from './policy.service.js';
import {
  ROOM_CAPACITY_PORT,
  type RoomCapacityPort,
} from './room-capacity.port.js';
import type {
  ArrivalFlagDto,
  ArrivalViewDto,
  IntakeSummaryViewDto,
} from './dto/admission.dto.js';
import { toArrivalFlagDto, toArrivalView } from './lobby.mappers.js';

const HOST_LEVEL_ROLES = new Set<string>(['OWNER', 'ADMIN', 'HOST']);

/**
 * T031 — host/assistant admission decisions over the request-scoped TENANT
 * client (Article VII). Every transition is a GUARDED
 * `updateMany(where: { id, state })` (compare-and-set, R7) so two racing actors
 * never produce a contradictory state; the loser gets a typed 409. HOST
 * own-meeting scope and the ASSISTANT live-grant requirement are enforced here
 * (R5), not in the guard.
 */
@Injectable({ scope: Scope.REQUEST })
export class AdmissionService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly tenantPrisma: TenantPrismaService,
    private readonly audit: AuditRecorder,
    private readonly policy: PolicyService,
    @Inject(INTAKE_SUMMARY_PORT)
    private readonly intake: IntakeSummaryPort,
    @Inject(ROOM_CAPACITY_PORT) private readonly capacity: RoomCapacityPort,
    @Inject(LOBBY_REALTIME_PORT) private readonly realtime: LobbyRealtimePort,
  ) {}

  /** The live, ordered (FIFO) waiting queue + decided rows on request. */
  async listQueue(
    actor: RequestActor,
    meetingId: string,
    includeDecided: boolean,
  ): Promise<{ items: ArrivalViewDto[]; room: import('./dto/room.dto.js').RoomStateDto }> {
    const room = await this.requireRoomReadable(actor, meetingId);
    const states = includeDecided
      ? (['WAITING', 'ADMITTED', 'DENIED'] as const)
      : (['WAITING'] as const);
    const rows = await this.tenantPrisma.tenant.lobbyArrival.findMany({
      where: { meetingId, state: { in: [...states] } },
      orderBy: { arrivedAt: 'asc' },
      include: { flags: true },
    });
    const role = actor.membership?.role ?? 'AUDITOR';
    const now = new Date();
    const items: ArrivalViewDto[] = [];
    for (const row of rows) {
      items.push(await this.project(row, role, now));
    }
    return { items, room };
  }

  /** Admit a waiting arrival (guarded WAITING→ADMITTED). Idempotent. */
  async admit(
    actor: RequestActor,
    meetingId: string,
    arrivalId: string,
  ): Promise<ArrivalViewDto> {
    const arrival = await this.requireArrival(actor, meetingId, arrivalId);
    await this.assertActorMayDecide(actor, meetingId, arrival, 'admit');

    // Idempotent: an already-ADMITTED arrival returns current state, no audit.
    if (arrival.state === 'ADMITTED') {
      return this.project(arrival, actor.membership?.role ?? 'HOST');
    }
    if (arrival.state !== 'WAITING') {
      throw notWaiting();
    }
    await this.assertCapacity(meetingId, arrival.lobbyRoomId);

    const isAssistant = actor.membership?.role === 'ASSISTANT';
    const decisionKind = isAssistant ? 'MANUAL_ASSISTANT' : 'MANUAL_HOST';
    const actorType = this.actorTypeFor(actor);
    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.lobbyArrival.updateMany({
        where: { id: arrivalId, state: 'WAITING' },
        data: {
          state: 'ADMITTED',
          decisionKind,
          decidedByAccountId: actor.accountId,
          decidedByActorType: actorType,
          admittedAt: now,
        },
      });
      if (result.count !== 1) throw notWaiting();
      const row = await tx.lobbyArrival.findUniqueOrThrow({
        where: { id: arrivalId },
        include: { flags: true },
      });
      await this.audit.record(
        LobbyEvents.admitted({
          organizationId: actor.membership?.organizationId ?? row.organizationId,
          actorAccountId: actor.accountId,
          arrivalId,
          decisionKind,
          correlationId: actor.correlationId,
        }),
        tx,
      );
      if (isAssistant) {
        await this.audit.record(
          LobbyEvents.prescreenAction({
            organizationId: row.organizationId,
            actorAccountId: actor.accountId,
            arrivalId,
            subtype: 'admit',
            correlationId: actor.correlationId,
          }),
          tx,
        );
      }
      return row;
    });
    this.publishDecided(meetingId, updated, actor);
    return this.project(updated, actor.membership?.role ?? 'HOST');
  }

  /** Deny a waiting arrival (guarded WAITING→DENIED). */
  async deny(
    actor: RequestActor,
    meetingId: string,
    arrivalId: string,
    reason: string | undefined,
  ): Promise<ArrivalViewDto> {
    const arrival = await this.requireArrival(actor, meetingId, arrivalId);
    await this.assertActorMayDecide(actor, meetingId, arrival, 'deny');
    if (arrival.state !== 'WAITING') throw notWaiting();

    const isAssistant = actor.membership?.role === 'ASSISTANT';
    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.lobbyArrival.updateMany({
        where: { id: arrivalId, state: 'WAITING' },
        data: {
          state: 'DENIED',
          decisionKind: isAssistant ? 'MANUAL_ASSISTANT' : 'MANUAL_HOST',
          decidedByAccountId: actor.accountId,
          decidedByActorType: this.actorTypeFor(actor),
          deniedAt: now,
          ...(reason !== undefined ? { decisionReason: reason } : {}),
        },
      });
      if (result.count !== 1) throw notWaiting();
      const row = await tx.lobbyArrival.findUniqueOrThrow({
        where: { id: arrivalId },
        include: { flags: true },
      });
      await this.audit.record(
        LobbyEvents.denied({
          organizationId: row.organizationId,
          actorAccountId: actor.accountId,
          arrivalId,
          reason,
          correlationId: actor.correlationId,
        }),
        tx,
      );
      if (isAssistant) {
        await this.audit.record(
          LobbyEvents.prescreenAction({
            organizationId: row.organizationId,
            actorAccountId: actor.accountId,
            arrivalId,
            subtype: 'deny',
            correlationId: actor.correlationId,
          }),
          tx,
        );
      }
      return row;
    });
    this.publishDecided(meetingId, updated, actor);
    return this.project(updated, actor.membership?.role ?? 'HOST');
  }

  /** Attach a pre-screening flag to an arrival (US4-AS5). */
  async flag(
    actor: RequestActor,
    meetingId: string,
    arrivalId: string,
    note: string,
  ): Promise<ArrivalFlagDto> {
    const arrival = await this.requireArrival(actor, meetingId, arrivalId);
    await this.assertActorMayDecide(actor, meetingId, arrival, 'flag');
    const flag = await this.prisma.$transaction(async (tx) => {
      const created = await tx.lobbyArrivalFlag.create({
        data: {
          organizationId: arrival.organizationId,
          arrivalId,
          note,
          createdByAccountId: actor.accountId,
          createdByActorType: this.actorTypeFor(actor),
        },
      });
      await this.audit.record(
        LobbyEvents.prescreenAction({
          organizationId: arrival.organizationId,
          actorAccountId: actor.accountId,
          arrivalId,
          subtype: 'flag',
          correlationId: actor.correlationId,
        }),
        tx,
      );
      return created;
    });
    const dto = toArrivalFlagDto(flag);
    this.realtime.flagAdded(meetingId, dto);
    return dto;
  }

  /** Host override of an assistant's decision — host always wins (FR-025/SC-008). */
  async override(
    actor: RequestActor,
    meetingId: string,
    arrivalId: string,
    outcome: 'ADMIT' | 'DENY',
    reason: string | undefined,
  ): Promise<ArrivalViewDto> {
    const role = actor.membership?.role;
    if (role === 'ASSISTANT' || role === undefined) {
      // Override is host/owner/admin only — an assistant is refused (recorded).
      await this.recordDenied(actor, arrivalId, 'override', 'override_host_only');
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'PERMISSION_DENIED',
        'Override is a host-only control',
      );
    }
    const arrival = await this.requireArrival(actor, meetingId, arrivalId);
    await this.assertOwnMeetingScope(actor, meetingId);
    if (arrival.state === 'LEFT') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'INVALID_LOBBY_STATE',
        'The arrival has left — override is meaningless',
      );
    }

    const superseded = {
      state: arrival.state,
      decisionKind: arrival.decisionKind,
      decidedByAccountId: arrival.decidedByAccountId,
    };
    const now = new Date();
    const newState = outcome === 'ADMIT' ? 'ADMITTED' : 'DENIED';
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.lobbyArrival.update({
        where: { id: arrivalId },
        data: {
          state: newState,
          decisionKind: 'MANUAL_HOST',
          decidedByAccountId: actor.accountId,
          decidedByActorType: this.actorTypeFor(actor),
          ...(outcome === 'ADMIT'
            ? { admittedAt: now, deniedAt: null }
            : { deniedAt: now, admittedAt: null }),
          ...(reason !== undefined ? { decisionReason: reason } : {}),
        },
        include: { flags: true },
      });
      await this.audit.record(
        LobbyEvents.hostOverride({
          organizationId: row.organizationId,
          actorAccountId: actor.accountId,
          arrivalId,
          supersededDecision: superseded,
          outcome: { state: newState, outcome },
          correlationId: actor.correlationId,
        }),
        tx,
      );
      return row;
    });
    this.publishDecided(meetingId, updated, actor);
    return this.project(updated, role);
  }

  // --- internals ------------------------------------------------------------

  private actorTypeFor(actor: RequestActor): 'HOST' | 'ASSISTANT' | 'OWNER_ADMIN' {
    const role = actor.membership?.role;
    if (role === 'ASSISTANT') return 'ASSISTANT';
    if (role === 'OWNER' || role === 'ADMIN') return 'OWNER_ADMIN';
    return 'HOST';
  }

  /** Read-scope: the room must exist and be readable; lazily synthesized state otherwise is room.service's job. */
  private async requireRoomReadable(
    actor: RequestActor,
    meetingId: string,
  ): Promise<import('./dto/room.dto.js').RoomStateDto> {
    await this.assertMeetingVisible(actor, meetingId);
    if (actor.membership?.role === 'ASSISTANT') {
      await this.assertAssistantGranted(actor, meetingId);
    }
    return this.roomStateDto(actor, meetingId);
  }

  private async requireArrival(
    actor: RequestActor,
    meetingId: string,
    arrivalId: string,
  ): Promise<LobbyArrival & { flags: LobbyArrivalFlag[] }> {
    const arrival = await this.tenantPrisma.tenant.lobbyArrival.findFirst({
      where: { id: arrivalId, meetingId },
      include: { flags: true },
    });
    if (arrival === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }
    return arrival;
  }

  /** Permission to decide: HOST own-scope + ASSISTANT live grant (R5). */
  private async assertActorMayDecide(
    actor: RequestActor,
    meetingId: string,
    arrival: LobbyArrival,
    attempted: string,
  ): Promise<void> {
    await this.assertOwnMeetingScope(actor, meetingId);
    if (actor.membership?.role === 'ASSISTANT') {
      const granted = await this.policy.isPrescreeningGranted(
        this.tenantPrisma.organizationId,
        meetingId,
        actor.accountId,
      );
      if (!granted) {
        await this.recordDenied(
          actor,
          arrival.id,
          attempted,
          'prescreen_not_granted',
        );
        throw new AppException(
          HttpStatus.FORBIDDEN,
          'PRESCREEN_NOT_GRANTED',
          'A live pre-screening grant is required for this action',
        );
      }
    }
  }

  /** HOST may act only on their own meetings; OWNER/ADMIN org-wide. */
  private async assertOwnMeetingScope(
    actor: RequestActor,
    meetingId: string,
  ): Promise<void> {
    const role = actor.membership?.role;
    if (role === 'OWNER' || role === 'ADMIN') return;
    if (role === 'HOST') {
      const meeting = await this.tenantPrisma.tenant.meeting.findFirst({
        where: { id: meetingId, hostAccountId: actor.accountId },
        select: { id: true },
      });
      if (meeting === null) {
        throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
      }
    }
    // ASSISTANT scope is the live grant (checked separately).
  }

  private async assertMeetingVisible(
    actor: RequestActor,
    meetingId: string,
  ): Promise<void> {
    const meeting = await this.tenantPrisma.tenant.meeting.findFirst({
      where: { id: meetingId },
      select: { id: true, hostAccountId: true },
    });
    if (meeting === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }
    const role = actor.membership?.role;
    if (role === 'HOST' && meeting.hostAccountId !== actor.accountId) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }
  }

  private async assertAssistantGranted(
    actor: RequestActor,
    meetingId: string,
  ): Promise<void> {
    const granted = await this.policy.isPrescreeningGranted(
      this.tenantPrisma.organizationId,
      meetingId,
      actor.accountId,
    );
    if (!granted) {
      await this.recordDenied(actor, meetingId, 'read_queue', 'prescreen_not_granted', 'LobbyRoom');
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'PRESCREEN_NOT_GRANTED',
        'A live pre-screening grant is required to view the queue',
      );
    }
  }

  private async assertCapacity(
    meetingId: string,
    lobbyRoomId: string,
  ): Promise<void> {
    const cap = await this.capacity.capacityFor(meetingId);
    if (cap === null) return;
    const admitted = await this.tenantPrisma.tenant.lobbyArrival.count({
      where: { lobbyRoomId, state: 'ADMITTED' },
    });
    if (admitted >= cap) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'LOBBY_CAPACITY_REACHED',
        'Admitting would exceed the configured capacity',
      );
    }
  }

  private async recordDenied(
    actor: RequestActor,
    targetId: string,
    attempted: string,
    reason: string,
    targetType: 'LobbyArrival' | 'LobbyRoom' = 'LobbyArrival',
  ): Promise<void> {
    const auditActor: LobbyActor = {
      actorType: 'ACCOUNT',
      actorAccountId: actor.accountId,
    };
    await this.audit.record(
      LobbyEvents.actionDenied({
        organizationId: this.tenantPrisma.organizationId,
        actor: auditActor,
        targetType,
        targetId,
        attempted,
        reason,
        correlationId: actor.correlationId,
      }),
    );
  }

  private async project(
    arrival: LobbyArrival & { flags?: LobbyArrivalFlag[] },
    role: string,
    now: Date = new Date(),
  ): Promise<ArrivalViewDto> {
    let summary: IntakeSummaryViewDto | null = null;
    if (HOST_LEVEL_ROLES.has(role)) {
      const fetched = await this.intake.summaryFor({
        organizationId: arrival.organizationId,
        meetingId: arrival.meetingId,
        arrivalIdentityKey: arrival.resolvedIdentityKey,
      });
      summary = fetched;
    }
    return toArrivalView(arrival, role as never, summary, now);
  }

  private publishDecided(
    meetingId: string,
    arrival: LobbyArrival & { flags?: LobbyArrivalFlag[] },
    actor: RequestActor,
  ): void {
    const decision = toArrivalView(
      { ...arrival, flags: [] },
      (actor.membership?.role ?? 'HOST') as never,
      null,
    ).decision;
    this.realtime.arrivalDecided(meetingId, {
      arrivalId: arrival.id,
      state: arrival.state,
      decision,
    });
  }

  private async roomStateDto(
    _actor: RequestActor,
    meetingId: string,
  ): Promise<import('./dto/room.dto.js').RoomStateDto> {
    const room = await this.tenantPrisma.tenant.lobbyRoom.findFirst({
      where: { meetingId },
    });
    const meeting = await this.tenantPrisma.tenant.meeting.findFirstOrThrow({
      where: { id: meetingId },
      select: { admissionPolicy: true },
    });
    const cap = await this.capacity.capacityFor(meetingId);
    const [waitingCount, admittedCount] = room
      ? await Promise.all([
          this.tenantPrisma.tenant.lobbyArrival.count({
            where: { lobbyRoomId: room.id, state: 'WAITING' },
          }),
          this.tenantPrisma.tenant.lobbyArrival.count({
            where: { lobbyRoomId: room.id, state: 'ADMITTED' },
          }),
        ])
      : [0, 0];
    return {
      meetingId,
      admissionPolicy:
        (room?.admissionPolicy ?? meeting.admissionPolicy) === 'OPEN'
          ? 'OPEN'
          : 'WAITING_ROOM',
      locked: room?.locked ?? false,
      lockedAt: room?.lockedAt != null ? room.lockedAt.toISOString() : null,
      lockedByAccountId: room?.lockedByAccountId ?? null,
      hostPresent: room?.hostPresentAt != null,
      waitingCount,
      admittedCount,
      capacity: cap,
    };
  }
}

function notWaiting(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'NOT_WAITING',
    'The arrival is not waiting — no decision applies',
  );
}
