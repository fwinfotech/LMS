import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { OrgRole, PrismaClient, VmRecording } from '@repo/database';

import type { MediaActor } from '../audit/media-events.js';
import { TokenService } from '../auth/token.service.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import { type RecordingPrincipal, RecordingService } from '../recording/recording.service.js';
import { RecordingPrivilegeRegistry } from '../recording/recording-privilege.registry.js';
import type { RecordingManifestDto } from './dto/privilege.dto.js';
import { toRecordingManifestDto } from './privilege.mappers.js';
import { RecordingManifestService } from './recording-manifest.service.js';
import { type SealAccessCaller, SealedSessionService } from './sealed-session.service.js';

/**
 * Feature 030 — the served-manifest READ service (US2/US3). Resolves the caller
 * (host/guest session token OR an org admin member access token), loads the recording
 * org-scoped, enforces the SEALED-session default-deny gate, derives the privileged
 * spans via the RecordingPrivilegeRegistry (the cycle-break: it consults the registry
 * interface, never PrivilegeModule's type — and the safe-default deriver yields the
 * FULL captured span), and builds the served manifest (captured span MINUS privileged
 * spans). The privileged interval [t0,t1] is NEVER in a returned segment (US2).
 */
@Injectable()
export class PrivilegeManifestReadService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly tokens: TokenService,
    private readonly recordings: RecordingService,
    private readonly manifests: RecordingManifestService,
    private readonly sealedSessions: SealedSessionService,
    private readonly registry: RecordingPrivilegeRegistry,
  ) {}

  /**
   * Build the served manifest for a recording (US2). The caller must be permitted to
   * read it: the SEALED gate refuses a non-host non-admin (default-deny, recorded).
   */
  async getManifest(input: {
    callerToken: string;
    recordingId: string;
    correlationId: string;
  }): Promise<RecordingManifestDto> {
    const caller = await this.resolveCaller(input.callerToken);
    const recording = await this.loadRecording(caller.organizationId, input.recordingId);

    // The SEALED-session default-deny gate (US3) — refuses + records a non-permitted
    // read of a sealed session's manifest before any bytes/segments are revealed.
    await this.sealedSessions.requireSealedAccess({
      organizationId: recording.organizationId,
      mediaSessionId: recording.mediaSessionId,
      meetingId: recording.meetingId,
      caller: caller.sealCaller,
      correlationId: input.correlationId,
    });

    // The privileged spans (via the registry deriver — the safe default yields none).
    const privileged = await this.registry.current().privilegedSpansFor({
      organizationId: recording.organizationId,
      recordingId: recording.id,
      mediaSessionId: recording.mediaSessionId,
      captured: { startedAt: recording.startedAt, stoppedAt: recording.stoppedAt },
    });

    const manifest = this.manifests.build({
      recordingId: recording.id,
      captured: { startedAt: recording.startedAt, stoppedAt: recording.stoppedAt },
      privileged,
    });
    return toRecordingManifestDto(manifest);
  }

  // --- caller resolution (the 008 recording-access resolveCaller pattern) ------

  private async resolveCaller(token: string): Promise<{
    organizationId: string;
    sealCaller: SealAccessCaller;
  }> {
    // An org member access token (ADMIN/OWNER/AUDITOR) → resolve the active membership.
    const access = await this.tokens.verifyAccessToken(token);
    if (access !== null) {
      const session = await this.prisma.vmSession.findUnique({
        where: { id: access.sid },
        include: {
          account: { include: { memberships: { where: { status: 'ACTIVE' } } } },
        },
      });
      const membership = session?.account.memberships[0];
      if (session === null || membership === undefined) throw invalidToken();
      const role = membership.role as OrgRole;
      const isAdmin = role === 'ADMIN' || role === 'OWNER';
      const auditActor: MediaActor = {
        actorType: 'ACCOUNT',
        actorAccountId: session.accountId,
      };
      return {
        organizationId: membership.organizationId,
        sealCaller: {
          organizationId: membership.organizationId,
          auditActor,
          role,
          isHost: false,
          isAdmin,
        },
      };
    }

    // Else a host/guest session token (the public recording surface).
    const principal: RecordingPrincipal = await this.recordings.resolvePrincipal(token);
    const role = principal.isHostToken ? 'HOST' : 'PARTICIPANT';
    return {
      organizationId: principal.organizationId,
      sealCaller: {
        organizationId: principal.organizationId,
        auditActor: principal.auditActor,
        role,
        isHost: principal.isHostToken,
        isAdmin: false,
      },
    };
  }

  private async loadRecording(organizationId: string, recordingId: string): Promise<VmRecording> {
    const recording = await this.prisma.vmRecording.findFirst({
      where: { id: recordingId, organizationId },
    });
    if (recording === null) throw notFound();
    return recording;
  }
}

function invalidToken(): AppException {
  return new AppException(HttpStatus.FORBIDDEN, 'INVALID_TOKEN', 'The token is not valid');
}
function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
}
