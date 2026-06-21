import { createHash } from 'node:crypto';

import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { OrgRole } from '@repo/database';
import type { PrismaClient, VmRecording } from '@repo/database';
import { decodeJwt } from 'jose';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import type { MediaActor } from '../audit/media-events.js';
import { RecordingEvents } from '../audit/recording-events.js';
import { TokenService } from '../auth/token.service.js';
import { AppException } from '../common/app.exception.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { OBJECT_STORAGE_PORT, type ObjectStoragePort } from './object-storage.port.js';
import { type RecordingPrincipal, RecordingService } from './recording.service.js';

/**
 * The resolved caller for an access request — a session principal (host/guest) OR a
 * member (account access token) with an org-scoped role. The recording host (a host
 * token whose account started the recording) and an org ADMIN/OWNER member are
 * permitted by default; everyone else is default-denied.
 */
interface AccessCaller {
  organizationId: string;
  accountId: string | null;
  guestIdentityId: string | null;
  auditActor: MediaActor;
  /** The coarse role for the audience decision: HOST | ADMIN | OWNER | AUDITOR | PARTICIPANT. */
  role: string;
  /** True only for a host-session token (used for the recording-host check). */
  isHostToken: boolean;
}
import type { RecordingAccessCapabilityDto, RecordingAccessUrlDto } from './dto/recording.dto.js';

/** The result of serving media — a binary stream + content type for the controller. */
export interface ServedMedia {
  bytes: Uint8Array;
  contentType: string;
  capability: RecordingAccessCapabilityDto;
}

/**
 * T039/T050 — the recording-access service (US3/US5 deleted-media branch). Owns the
 * default-deny access authorization + the signed-URL issuance + the media serve
 * (re-verify + decrypt + stream) + the FULL access audit (issuance + each use +
 * each denial — access ALWAYS has evidentiary value, no telemetry analogue). The
 * signed access token is minted with the EXISTING TokenService/jose key and is
 * SINGLE-RECORDING-scoped; only its sha256 hash is stored (the 002 join-link rule).
 * The serve endpoint RE-VERIFIES the token server-side on every fetch so an
 * expired / forged / cross-recording / cross-org token presented directly is
 * refused + recorded.
 */
@Injectable()
export class RecordingAccessService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly tokens: TokenService,
    private readonly audit: AuditRecorder,
    @Inject(OBJECT_STORAGE_PORT) private readonly storage: ObjectStoragePort,
    private readonly recordings: RecordingService,
  ) {}

  /**
   * Issue a signed access URL (default-deny). Resolve the caller (raw client,
   * org-claim scope) → 404 if cross-org → 409 if not finalized / deleted →
   * authorizeAccess (audience check) → mint a single-recording token → persist a
   * grant storing ONLY the token hash → record recording.access_url_issued.
   */
  async issueAccessUrl(input: {
    sessionToken: string;
    recordingId: string;
    capability: RecordingAccessCapabilityDto;
    correlationId: string;
  }): Promise<RecordingAccessUrlDto> {
    const caller = await this.resolveCaller(input.sessionToken);
    const recording = await this.loadRecording(caller.organizationId, input.recordingId);

    await this.authorizeAccess(caller, recording, input.capability, input.correlationId);

    if (recording.status === 'DELETED_BY_RETENTION') {
      await this.recordAccessEvent(caller, recording, {
        eventType: 'ACCESS_DENIED',
        reason: 'deleted_by_retention',
        correlationId: input.correlationId,
      });
      throw recordingDeletedByRetention();
    }
    if (recording.status !== 'FINALIZED' || recording.storageKey === null) {
      throw recordingNotFinalized();
    }

    const issuedAt = new Date();
    const expiresAt = new Date(issuedAt.getTime() + this.env.recordingAccessUrlTtlSec * 1000);
    const token = await this.tokens.signRecordingAccessToken(
      { rid: recording.id, org: recording.organizationId, cap: input.capability },
      expiresAt,
    );
    const tokenHash = sha256Hex(token);

    await this.prisma.recordingAccessGrant.create({
      data: {
        organizationId: recording.organizationId,
        recordingId: recording.id,
        granteeActorType: caller.auditActor.actorType,
        granteeAccountId: caller.accountId,
        granteeGuestId: caller.guestIdentityId,
        granteeRole: caller.role,
        capability: input.capability,
        tokenHash,
        issuedByAccountId: caller.accountId,
        issuedAt,
        expiresAt,
        correlationId: input.correlationId,
      },
    });

    await this.audit.record(
      RecordingEvents.accessUrlIssued({
        organizationId: recording.organizationId,
        actor: caller.auditActor,
        recordingId: recording.id,
        capability: input.capability,
        correlationId: input.correlationId,
      }),
    );
    await this.recordAccessEvent(caller, recording, {
      eventType: 'URL_ISSUED',
      capability: input.capability,
      correlationId: input.correlationId,
    });

    return {
      url: `/recordings/${recording.id}/media?token=${encodeURIComponent(token)}`,
      capability: input.capability,
      expiresAt: expiresAt.toISOString(),
    };
  }

  /**
   * Resolve the access caller from EITHER a member account access token (an org
   * ADMIN/OWNER/AUDITOR) OR a session token (host/guest). A member token resolves
   * the active membership + role; a host/guest session token resolves via the
   * recording service's shared principal resolver. Else 403 INVALID_TOKEN.
   */
  private async resolveCaller(token: string): Promise<AccessCaller> {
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
      return {
        organizationId: membership.organizationId,
        accountId: session.accountId,
        guestIdentityId: null,
        auditActor: { actorType: 'ACCOUNT', actorAccountId: session.accountId },
        role: membership.role as OrgRole,
        isHostToken: false,
      };
    }

    // Fall back to a host/guest session token (the public recording surface).
    const principal: RecordingPrincipal = await this.recordings.resolvePrincipal(token);
    return {
      organizationId: principal.organizationId,
      accountId: principal.accountId,
      guestIdentityId: principal.guestIdentityId,
      auditActor: principal.auditActor,
      role: principal.isHostToken ? 'HOST' : 'PARTICIPANT',
      isHostToken: principal.isHostToken,
    };
  }

  /**
   * Serve the media (the signed-URL target). RE-VERIFY the token server-side
   * (signature + recordingId + org + capability + expiry) → classify a forged
   * (INVALID_TOKEN) vs expired (ACCESS_URL_EXPIRED) vs cross (RECORDING_ACCESS_DENIED)
   * token → refuse a deleted (409) / integrity-mismatch (409) recording → else
   * get + decrypt + stream, and record recording.viewed/downloaded.
   */
  async serveMedia(input: {
    recordingId: string;
    token: string;
    correlationId: string;
  }): Promise<ServedMedia> {
    if (input.token.length === 0) throw invalidToken();

    const claims = await this.tokens.verifyRecordingAccessToken(input.token);
    if (claims === null) {
      // Distinguish an EXPIRED token (decodable, exp elapsed) from a forged one.
      if (this.isExpiredToken(input.token)) {
        await this.recordServeDenial(
          input.recordingId,
          input.token,
          'expired',
          input.correlationId,
        );
        throw accessUrlExpired();
      }
      await this.recordServeDenial(input.recordingId, input.token, 'forged', input.correlationId);
      throw invalidToken();
    }

    // Single-recording + cross-org scope: the token grants ONLY its one recording.
    if (claims.rid !== input.recordingId) {
      await this.recordServeDenial(
        input.recordingId,
        input.token,
        'cross_recording',
        input.correlationId,
      );
      throw recordingAccessDenied();
    }

    const recording = await this.findRecordingByIdAndOrg(input.recordingId, claims.org);
    if (recording === null) {
      // The recording is not in the token's org (cross-org) — refused.
      await this.recordServeDenial(
        input.recordingId,
        input.token,
        'cross_org',
        input.correlationId,
      );
      throw recordingAccessDenied();
    }

    // The grant must still be valid (not revoked).
    const tokenHash = sha256Hex(input.token);
    const grant = await this.prisma.recordingAccessGrant.findUnique({
      where: { tokenHash },
    });
    if (grant !== null && grant.revokedAt !== null) {
      await this.recordServeDenialFor(recording, 'revoked', input.correlationId);
      throw recordingAccessDenied();
    }

    if (recording.status === 'DELETED_BY_RETENTION') {
      await this.recordServeDenialFor(recording, 'deleted_by_retention', input.correlationId);
      throw recordingDeletedByRetention();
    }
    if (recording.integrityMismatch) {
      await this.recordServeDenialFor(recording, 'integrity_mismatch', input.correlationId);
      throw recordingIntegrityFailed();
    }
    if (recording.status !== 'FINALIZED' || recording.storageKey === null) {
      throw recordingNotFinalized();
    }

    const bytes = await this.storage.get({ key: recording.storageKey });
    if (bytes === null) {
      // The media is gone (treated as deleted-by-retention from the caller's view).
      await this.recordServeDenialFor(recording, 'deleted_by_retention', input.correlationId);
      throw recordingDeletedByRetention();
    }

    // Record the USE (view|download). The grant's grantee is the audit actor.
    const actor = this.grantActor(grant);
    if (claims.cap === 'DOWNLOAD') {
      await this.audit.record(
        RecordingEvents.downloaded({
          organizationId: recording.organizationId,
          actor,
          recordingId: recording.id,
          correlationId: input.correlationId,
        }),
      );
      await this.appendAccessEvent(recording, {
        eventType: 'DOWNLOADED',
        actor,
        actorRole: grant?.granteeRole ?? null,
        capability: 'DOWNLOAD',
        grantId: grant?.id ?? null,
        correlationId: input.correlationId,
      });
    } else {
      await this.audit.record(
        RecordingEvents.viewed({
          organizationId: recording.organizationId,
          actor,
          recordingId: recording.id,
          correlationId: input.correlationId,
        }),
      );
      await this.appendAccessEvent(recording, {
        eventType: 'VIEWED',
        actor,
        actorRole: grant?.granteeRole ?? null,
        capability: 'VIEW',
        grantId: grant?.id ?? null,
        correlationId: input.correlationId,
      });
    }

    return { bytes, contentType: 'video/webm', capability: claims.cap };
  }

  // --- authorization ----------------------------------------------------------

  /**
   * The default-deny audience check: the recording host, an admin (ADMIN/OWNER), or
   * an explicitly granted role per the recording's appliedTemplateConfig.playbackAudience.
   * A non-permitted caller → record recording.access_denied(not_permitted) + an
   * ACCESS_DENIED access event + 403 RECORDING_ACCESS_DENIED (no URL, no media).
   * Auditors are NOT granted view/download unless the playbackAudience explicitly
   * lists their role (FR-014/US6-AS4).
   */
  async authorizeAccess(
    caller: AccessCaller,
    recording: VmRecording,
    capability: RecordingAccessCapabilityDto,
    cid: string,
  ): Promise<void> {
    void capability;
    const audience = this.audienceFor(recording);
    const isRecordingHost =
      caller.isHostToken &&
      recording.startedByAccountId !== null &&
      recording.startedByAccountId === caller.accountId;
    const isAdmin = caller.role === 'ADMIN' || caller.role === 'OWNER';
    if (isRecordingHost || isAdmin || audience.includes(caller.role)) return;

    await this.audit.record(
      RecordingEvents.accessDenied({
        organizationId: recording.organizationId,
        actor: caller.auditActor,
        recordingId: recording.id,
        reason: 'not_permitted',
        correlationId: cid,
      }),
    );
    await this.recordAccessEvent(caller, recording, {
      eventType: 'ACCESS_DENIED',
      reason: 'not_permitted',
      correlationId: cid,
    });
    throw recordingAccessDenied();
  }

  // --- helpers ----------------------------------------------------------------

  /** Load a recording in the caller's org; 404 if absent / cross-org (tenant isolation). */
  private async loadRecording(organizationId: string, recordingId: string): Promise<VmRecording> {
    const recording = await this.prisma.vmRecording.findFirst({
      where: { id: recordingId, organizationId },
    });
    if (recording === null) throw notFound();
    return recording;
  }

  private async findRecordingByIdAndOrg(
    recordingId: string,
    organizationId: string,
  ): Promise<VmRecording | null> {
    return this.prisma.vmRecording.findFirst({
      where: { id: recordingId, organizationId },
    });
  }

  /** The playback audience roles for a recording (from the snapshot template config). */
  private audienceFor(recording: VmRecording): string[] {
    const config = recording.appliedTemplateConfig;
    if (config !== null && typeof config === 'object' && !Array.isArray(config)) {
      const audience = (config as Record<string, unknown>)['playbackAudience'];
      if (Array.isArray(audience)) {
        return audience.filter((r): r is string => typeof r === 'string');
      }
    }
    return ['HOST', 'ADMIN'];
  }

  /** Whether a token is decodable with an elapsed exp (an expired URL, not a forgery). */
  private isExpiredToken(token: string): boolean {
    try {
      const payload = decodeJwt(token);
      if (typeof payload.exp !== 'number') return false;
      return payload.exp * 1000 <= Date.now();
    } catch {
      return false;
    }
  }

  private grantActor(
    grant: {
      granteeActorType: string;
      granteeAccountId: string | null;
      granteeGuestId: string | null;
    } | null,
  ): MediaActor {
    if (grant === null) return { actorType: 'SYSTEM' };
    if (grant.granteeActorType === 'ACCOUNT' && grant.granteeAccountId !== null) {
      return { actorType: 'ACCOUNT', actorAccountId: grant.granteeAccountId };
    }
    if (grant.granteeActorType === 'GUEST' && grant.granteeGuestId !== null) {
      return { actorType: 'GUEST', actorGuestId: grant.granteeGuestId };
    }
    return { actorType: 'SYSTEM' };
  }

  /** Record a serve denial where we have not yet resolved the recording row. */
  private async recordServeDenial(
    recordingId: string,
    token: string,
    reason: string,
    cid: string,
  ): Promise<void> {
    void token;
    const recording = await this.prisma.vmRecording.findUnique({ where: { id: recordingId } });
    if (recording === null) return; // cannot attribute to a recording row
    await this.recordServeDenialFor(recording, reason, cid);
  }

  /** Record a serve denial for a known recording (audit + access event). */
  private async recordServeDenialFor(
    recording: VmRecording,
    reason: string,
    cid: string,
  ): Promise<void> {
    await this.audit.record(
      RecordingEvents.accessDenied({
        organizationId: recording.organizationId,
        actor: { actorType: 'SYSTEM' },
        recordingId: recording.id,
        reason,
        correlationId: cid,
      }),
    );
    await this.prisma.recordingAccessEvent.create({
      data: {
        organizationId: recording.organizationId,
        recordingId: recording.id,
        meetingId: recording.meetingId,
        eventType: 'ACCESS_DENIED',
        actorType: 'SYSTEM',
        reason,
        correlationId: cid,
      },
    });
  }

  /** Append a RecordingAccessEvent for a caller-driven access (issue/denial). */
  private async recordAccessEvent(
    caller: AccessCaller,
    recording: VmRecording,
    input: {
      eventType: 'URL_ISSUED' | 'ACCESS_DENIED';
      capability?: RecordingAccessCapabilityDto;
      reason?: string;
      correlationId: string;
    },
  ): Promise<void> {
    await this.prisma.recordingAccessEvent.create({
      data: {
        organizationId: recording.organizationId,
        recordingId: recording.id,
        meetingId: recording.meetingId,
        eventType: input.eventType,
        actorType: caller.auditActor.actorType,
        actorAccountId: caller.accountId,
        actorGuestId: caller.guestIdentityId,
        actorRole: caller.role,
        ...(input.capability !== undefined ? { capability: input.capability } : {}),
        ...(input.reason !== undefined ? { reason: input.reason } : {}),
        correlationId: input.correlationId,
      },
    });
  }

  /** Append a RecordingAccessEvent for a grant-driven use (view/download). */
  private async appendAccessEvent(
    recording: VmRecording,
    input: {
      eventType: 'VIEWED' | 'DOWNLOADED';
      actor: MediaActor;
      actorRole: string | null;
      capability: RecordingAccessCapabilityDto;
      grantId: string | null;
      correlationId: string;
    },
  ): Promise<void> {
    await this.prisma.recordingAccessEvent.create({
      data: {
        organizationId: recording.organizationId,
        recordingId: recording.id,
        meetingId: recording.meetingId,
        eventType: input.eventType,
        actorType: input.actor.actorType,
        actorAccountId: input.actor.actorType === 'ACCOUNT' ? input.actor.actorAccountId : null,
        actorGuestId: input.actor.actorType === 'GUEST' ? input.actor.actorGuestId : null,
        actorRole: input.actorRole,
        capability: input.capability,
        grantId: input.grantId,
        correlationId: input.correlationId,
      },
    });
  }
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function invalidToken(): AppException {
  return new AppException(HttpStatus.FORBIDDEN, 'INVALID_TOKEN', 'The access token is not valid');
}
function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
}
function recordingAccessDenied(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'RECORDING_ACCESS_DENIED',
    'You are not permitted to access this recording',
  );
}
function accessUrlExpired(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'ACCESS_URL_EXPIRED',
    'This access link has expired — request access again',
  );
}
function recordingNotFinalized(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'RECORDING_NOT_FINALIZED',
    'This recording has no finalized media to access',
  );
}
function recordingDeletedByRetention(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'RECORDING_DELETED_BY_RETENTION',
    'This recording was deleted per the retention policy',
  );
}
function recordingIntegrityFailed(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'RECORDING_INTEGRITY_FAILED',
    'This recording could not be served — its integrity could not be confirmed',
  );
}
