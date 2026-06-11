import { HttpStatus, Inject, Injectable, Scope } from '@nestjs/common';
import type { LobbyRoom, Meeting, PrismaClient } from '@repo/database';
import { Prisma } from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { LobbyEvents } from '../audit/lobby-events.js';
import { AppException } from '../common/app.exception.js';
import type { RequestActor } from '../common/request-actor.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import type { RoomStateDto } from './dto/room.dto.js';
import {
  LOBBY_REALTIME_PORT,
  type LobbyRealtimePort,
} from './lobby-realtime.port.js';
import {
  ROOM_CAPACITY_PORT,
  type RoomCapacityPort,
} from './room-capacity.port.js';

/**
 * T045 — room state + lock/unlock/host-present over the request-scoped TENANT
 * client (Article VII). Lock is a host-present control (C6): locking before any
 * host is present is INVALID_LOBBY_STATE and the disallowed attempt is recorded
 * (US2-AS6). Lock/unlock are idempotent and emit audit + a realtime delta. A
 * waiting-room-only control on an OPEN-policy meeting is ADMISSION_POLICY_OPEN
 * (FR-003).
 */
@Injectable({ scope: Scope.REQUEST })
export class RoomService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly tenantPrisma: TenantPrismaService,
    private readonly audit: AuditRecorder,
    @Inject(ROOM_CAPACITY_PORT) private readonly capacity: RoomCapacityPort,
    @Inject(LOBBY_REALTIME_PORT) private readonly realtime: LobbyRealtimePort,
  ) {}

  async getRoom(actor: RequestActor, meetingId: string): Promise<RoomStateDto> {
    const meeting = await this.requireMeeting(actor, meetingId);
    const room = await this.tenantPrisma.tenant.lobbyRoom.findFirst({
      where: { meetingId },
    });
    return this.toDto(meetingId, meeting, room);
  }

  async lock(actor: RequestActor, meetingId: string): Promise<RoomStateDto> {
    const meeting = await this.requireMeeting(actor, meetingId);
    await this.assertOwnMeetingScope(actor, meetingId);
    const room = await this.ensureRoom(actor, meetingId, meeting);

    if (room.admissionPolicy === 'OPEN') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'ADMISSION_POLICY_OPEN',
        'Lock is a waiting-room-only control; this meeting admits openly',
      );
    }

    if (room.hostPresentAt === null) {
      // Lock before a host is present is disallowed AND recorded (US2-AS6, C6).
      await this.audit.record(
        LobbyEvents.actionDenied({
          organizationId: room.organizationId,
          actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
          targetType: 'LobbyRoom',
          targetId: room.id,
          attempted: 'lock',
          reason: 'no_host_present',
          correlationId: actor.correlationId,
        }),
      );
      throw new AppException(
        HttpStatus.CONFLICT,
        'INVALID_LOBBY_STATE',
        'A host must be present before the room can be locked',
      );
    }

    // Idempotent: already locked → return current state, no new audit.
    if (room.locked) return this.toDto(meetingId, meeting, room);

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.lobbyRoom.update({
        where: { id: room.id },
        data: {
          locked: true,
          lockedAt: new Date(),
          lockedByAccountId: actor.accountId,
        },
      });
      await this.audit.record(
        LobbyEvents.roomLocked({
          organizationId: row.organizationId,
          actorAccountId: actor.accountId,
          roomId: row.id,
          correlationId: actor.correlationId,
        }),
        tx,
      );
      return row;
    });
    const dto = await this.toDto(meetingId, meeting, updated);
    this.realtime.roomChanged(meetingId, dto);
    return dto;
  }

  async unlock(actor: RequestActor, meetingId: string): Promise<RoomStateDto> {
    const meeting = await this.requireMeeting(actor, meetingId);
    await this.assertOwnMeetingScope(actor, meetingId);
    const room = await this.ensureRoom(actor, meetingId, meeting);

    if (!room.locked) return this.toDto(meetingId, meeting, room);

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.lobbyRoom.update({
        where: { id: room.id },
        data: { locked: false, lockedAt: null, lockedByAccountId: null },
      });
      await this.audit.record(
        LobbyEvents.roomUnlocked({
          organizationId: row.organizationId,
          actorAccountId: actor.accountId,
          roomId: row.id,
          correlationId: actor.correlationId,
        }),
        tx,
      );
      return row;
    });
    const dto = await this.toDto(meetingId, meeting, updated);
    this.realtime.roomChanged(meetingId, dto);
    return dto;
  }

  /** Mark a host present (enables the lock control + notification fan-in). */
  async markHostPresent(
    actor: RequestActor,
    meetingId: string,
  ): Promise<RoomStateDto> {
    const meeting = await this.requireMeeting(actor, meetingId);
    await this.assertHostOnly(actor, meetingId);
    const room = await this.ensureRoom(actor, meetingId, meeting);
    if (room.hostPresentAt !== null) return this.toDto(meetingId, meeting, room);
    const updated = await this.tenantPrisma.tenant.lobbyRoom.update({
      where: { id: room.id },
      data: { hostPresentAt: new Date() },
    });
    const dto = await this.toDto(meetingId, meeting, updated);
    this.realtime.roomChanged(meetingId, dto);
    return dto;
  }

  // --- internals ------------------------------------------------------------

  private async ensureRoom(
    actor: RequestActor,
    meetingId: string,
    meeting: Meeting,
  ): Promise<LobbyRoom> {
    const existing = await this.tenantPrisma.tenant.lobbyRoom.findFirst({
      where: { meetingId },
    });
    if (existing !== null) return existing;
    try {
      return await this.tenantPrisma.tenant.lobbyRoom.create({
        data: {
          organizationId: this.tenantPrisma.organizationId,
          meetingId,
          admissionPolicy: meeting.admissionPolicy,
        },
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        const row = await this.tenantPrisma.tenant.lobbyRoom.findFirst({
          where: { meetingId },
        });
        if (row !== null) return row;
      }
      throw err;
    }
  }

  private async requireMeeting(
    actor: RequestActor,
    meetingId: string,
  ): Promise<Meeting> {
    const meeting = await this.tenantPrisma.tenant.meeting.findFirst({
      where: { id: meetingId },
    });
    if (meeting === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }
    if (
      actor.membership?.role === 'HOST' &&
      meeting.hostAccountId !== actor.accountId
    ) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }
    return meeting;
  }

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
  }

  /** host-present is host/owner/admin only (FR per room.md). */
  private async assertHostOnly(
    actor: RequestActor,
    meetingId: string,
  ): Promise<void> {
    const role = actor.membership?.role;
    if (role === 'OWNER' || role === 'ADMIN' || role === 'HOST') {
      await this.assertOwnMeetingScope(actor, meetingId);
      return;
    }
    throw new AppException(
      HttpStatus.FORBIDDEN,
      'PERMISSION_DENIED',
      'Only a host/owner/admin can mark host presence',
    );
  }

  private async toDto(
    meetingId: string,
    meeting: Meeting,
    room: LobbyRoom | null,
  ): Promise<RoomStateDto> {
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
    const policy = (room?.admissionPolicy ?? meeting.admissionPolicy) === 'OPEN'
      ? 'OPEN'
      : 'WAITING_ROOM';
    return {
      meetingId,
      admissionPolicy: policy,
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
