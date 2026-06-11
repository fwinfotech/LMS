import { HttpStatus, Injectable } from '@nestjs/common';
import type { RequestActor } from '../common/request-actor.js';
import { AppException } from '../common/app.exception.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import type { SessionRosterDto } from './dto/session-room.dto.js';
import { meetingLayoutToMode, toRosterEntry } from './media.mappers.js';
import type { MediaRoomModeWire } from './dto/media-access.dto.js';

/**
 * T069 — staff observation read (US3/US4 host quality view). Read-only live
 * roster + per-participant quality for an owned meeting, over the request-scoped
 * TENANT client (Article VII). HOST own-meeting scope is enforced here (a HOST
 * addressing another host's meeting → 404, indistinguishable); OWNER/ADMIN
 * org-wide. `MFA_ENROLLMENT_REQUIRED` is NOT applied (session:read is
 * non-privileged, like lobby:read).
 */
@Injectable()
export class SessionAdminService {
  constructor(private readonly tenantPrisma: TenantPrismaService) {}

  async readRoster(
    actor: RequestActor,
    meetingId: string,
  ): Promise<SessionRosterDto> {
    const meeting = await this.tenantPrisma.tenant.meeting.findFirst({
      where: { id: meetingId },
      select: { id: true, hostAccountId: true, layoutMode: true },
    });
    if (meeting === null) throw notFound();
    const role = actor.membership?.role;
    if (role === 'HOST' && meeting.hostAccountId !== actor.accountId) {
      throw notFound();
    }

    const session = await this.tenantPrisma.tenant.mediaSession.findFirst({
      where: { meetingId },
      orderBy: { startedAt: 'desc' },
    });
    const roster =
      session !== null
        ? await this.tenantPrisma.tenant.participantMediaState.findMany({
            where: {
              mediaSessionId: session.id,
              connectionState: { in: ['CONNECTING', 'CONNECTED', 'RECONNECTING'] },
            },
            orderBy: { joinedAt: 'asc' },
          })
        : [];
    const connectedCount = roster.filter(
      (r) => r.connectionState === 'CONNECTED' || r.connectionState === 'RECONNECTING',
    ).length;
    return {
      meetingId,
      mode: (session?.mode ?? meetingLayoutToMode(meeting.layoutMode)) as MediaRoomModeWire,
      roster: roster.map(toRosterEntry),
      connectedCount,
    };
  }
}

function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
}
