import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type {
  MediaSession,
  ParticipantMediaState,
  PrismaClient,
  ScreenShareEvent,
  ScreenShareState,
} from '@repo/database';
import { Prisma } from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import type { MediaActor } from '../audit/media-events.js';
import { ScreenShareEvents } from '../audit/screen-share-events.js';
import { TokenService } from '../auth/token.service.js';
import { AppException } from '../common/app.exception.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import type {
  ShareContentType,
  SharePermissionMode,
  ShareStateDto,
  StartShareResponseDto,
} from './dto/screen-share.dto.js';
import {
  MEDIA_SERVER_PORT,
  type MediaServerPort,
} from './media-server.port.js';
import {
  canStartShare,
  resolveShareStart,
  toActiveShare,
  toPendingRequest,
  toShareState,
  toShareStartedPayload,
  toShareStateDelta,
  toStartShareResponse,
  type TakeoverPolicy,
} from './screen-share.mappers.js';
import {
  SHARE_RECORDING_PORT,
  type ShareRecordingPort,
} from './share-recording.port.js';
import {
  SESSION_REALTIME_PORT,
  type SessionRealtimePort,
} from './session-realtime.port.js';
import {
  TEMPLATE_SHARE_POLICY_PORT,
  type TemplateSharePolicyPort,
} from './template-share-policy.port.js';

/** A verified session principal resolved from a guest_session/meeting_host token (R6). */
export interface SharePrincipal {
  organizationId: string;
  meetingId: string;
  occurrenceId: string | null;
  resolvedIdentityKey: string;
  accountId: string | null;
  claimedDisplayName: string;
  isHostToken: boolean;
  auditActor: MediaActor;
}

/**
 * The non-host takeover policy is the spec's deterministic rule: host always
 * takes over; a non-host start over an active share is REFUSED (the room stays at
 * the single prior share). Configurable surface for a future policy change.
 */
const NON_HOST_TAKEOVER_POLICY: TakeoverPolicy = 'refuse';

/**
 * T023/T029/T030 — the screen-share lifecycle service (US1/US6). Owns the PUBLIC
 * share path: verifies the 002 `guest_session`/`meeting_host` token IN-HANDLER
 * (R6) and scopes by the token's `org` claim via the RAW PrismaClient (never the
 * request-scoped TenantPrismaService — guests have no @OrgScoped request, the 004
 * split). Default-deny on every share-start (FR-005/FR-006); the one-active-share
 * invariant with takeover is enforced here via a guarded compare-and-set on
 * ScreenShareState.activeShareEventId (proven under contention by US6).
 */
@Injectable()
export class ScreenShareService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly tokens: TokenService,
    private readonly audit: AuditRecorder,
    @Inject(MEDIA_SERVER_PORT) private readonly mediaServer: MediaServerPort,
    @Inject(SESSION_REALTIME_PORT) private readonly realtime: SessionRealtimePort,
    @Inject(TEMPLATE_SHARE_POLICY_PORT)
    private readonly templatePolicy: TemplateSharePolicyPort,
    @Inject(SHARE_RECORDING_PORT) private readonly recording: ShareRecordingPort,
  ) {}

  /** The participant's authoritative share-state view (FR-024). */
  async getShareState(
    sessionToken: string,
    meetingId: string,
  ): Promise<ShareStateDto> {
    const principal = await this.resolvePrincipal(sessionToken);
    if (principal.meetingId !== meetingId) throw notFound();
    await this.requireMeeting(principal);

    const session = await this.findSession(principal);
    const recordingState = await this.recording.recordingStateFor(meetingId);
    if (session === null) {
      // No room yet: default-deny share state; host can still share once live.
      const policy = await this.templatePolicy.defaultPolicyFor(meetingId);
      return toShareState({
        meetingId,
        state: null,
        mediaSessionId: null,
        maxConcurrentShares: this.env.screenShareMaxConcurrent,
        permissionMode: policy.permissionMode as SharePermissionMode,
        canShare: principal.isHostToken,
        activeShare: null,
        spotlightParticipantId: null,
        recordingActive: recordingState.recordingActive,
        pendingRequests: [],
      });
    }

    const state = await this.findState(session.id);
    const permissionMode = (state?.permissionMode ??
      'HOST_ONLY') as SharePermissionMode;
    const hasActiveGrant =
      state !== null &&
      (await this.hasActiveGrant(state.id, principal.resolvedIdentityKey));
    const canShare = canStartShare({
      callerIsHost: principal.isHostToken,
      permissionMode,
      hasActiveGrant,
    });

    const activeEvent =
      state?.activeShareEventId != null
        ? await this.prisma.screenShareEvent.findFirst({
            where: {
              id: state.activeShareEventId,
              organizationId: principal.organizationId,
            },
          })
        : null;
    const activeShare =
      activeEvent !== null && activeEvent.endedAt === null
        ? toActiveShare(
            activeEvent,
            await this.findParticipantById(activeEvent.targetParticipantId),
          )
        : null;

    // Pending requests are HOST-only on the wire (default-deny).
    const pendingRequests =
      principal.isHostToken && state !== null
        ? await this.loadPendingRequests(state.id, principal.organizationId)
        : [];

    return toShareState({
      meetingId,
      state,
      mediaSessionId: session.id,
      maxConcurrentShares: state?.maxConcurrentShares ?? this.env.screenShareMaxConcurrent,
      permissionMode,
      canShare,
      activeShare,
      spotlightParticipantId: state?.spotlightParticipantId ?? null,
      recordingActive: recordingState.recordingActive,
      pendingRequests,
    });
  }

  /**
   * Start a share (US1, US6). Default-deny authorization; one-active-share with
   * takeover via a guarded CAS on ScreenShareState.activeShareEventId; mints an
   * AUGMENTED credential carrying the screen-share publish capability ONLY for an
   * authorized start. NEVER stores the token.
   */
  async startShare(
    sessionToken: string,
    meetingId: string,
    contentType: ShareContentType,
    correlationId: string,
  ): Promise<StartShareResponseDto> {
    const principal = await this.resolvePrincipal(sessionToken);
    if (principal.meetingId !== meetingId) throw notFound();
    await this.requireMeeting(principal);
    const session = await this.requireLiveSession(principal);
    const state = await this.ensureState(principal, session);

    // Default-deny authorization (FR-005/FR-006).
    const hasActiveGrant = await this.hasActiveGrant(
      state.id,
      principal.resolvedIdentityKey,
    );
    const permitted = canStartShare({
      callerIsHost: principal.isHostToken,
      permissionMode: state.permissionMode as SharePermissionMode,
      hasActiveGrant,
    });
    if (!permitted) {
      await this.audit.record(
        ScreenShareEvents.startDenied({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          meetingId,
          reason: 'not_permitted',
          correlationId,
        }),
      );
      await this.recordDenialEvent(principal, state, session, 'START_DENIED', {
        reason: 'not_permitted',
      }, correlationId);
      throw shareNotPermitted();
    }

    // The presenter must be a known participant of this room (so the share is
    // attributable to a roster identity). A host who has not yet joined the
    // media plane is not a valid presenter.
    const presenter = await this.findRow(session.id, principal.resolvedIdentityKey);
    if (presenter === null) {
      throw mediaSessionNotActive('You must join the room before sharing');
    }

    // One-active-share resolution (FR-014/FR-016). Determine the deterministic
    // outcome from the current active count + the configurable limit.
    const activeCount = await this.countActiveShares(state.id);
    const outcome = resolveShareStart({
      callerIsHost: principal.isHostToken,
      activeCount,
      maxConcurrentShares: state.maxConcurrentShares,
      takeoverPolicy: NON_HOST_TAKEOVER_POLICY,
    });
    if (outcome === 'REFUSE') {
      await this.audit.record(
        ScreenShareEvents.startDenied({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          meetingId,
          reason: 'another_sharing',
          correlationId,
        }),
      );
      await this.recordDenialEvent(principal, state, session, 'START_DENIED', {
        reason: 'another_sharing',
      }, correlationId);
      throw anotherParticipantSharing();
    }

    // Mint the AUGMENTED credential (only after authorization succeeds).
    const minted = await this.mediaServer.mintToken({
      roomName: session.roomName,
      identity: principal.resolvedIdentityKey,
      displayName: principal.claimedDisplayName,
      participantRole: presenter.participantRole,
      ttlSec: this.env.mediaTokenTtlSec,
      canPublishScreenShare: true,
    });

    const now = new Date();
    const takeover = outcome === 'TAKEOVER' || outcome === 'REPLACE';

    const result = await this.prisma.$transaction(async (tx) => {
      // When taking over, end the single current active share atomically.
      let replacedShareEventId: string | null = null;
      if (takeover) {
        const prior = await tx.screenShareEvent.findFirst({
          where: {
            screenShareStateId: state.id,
            organizationId: principal.organizationId,
            endedAt: null,
            eventType: { in: ['STARTED', 'TAKEN_OVER'] },
          },
          orderBy: { startedAt: 'desc' },
        });
        if (prior !== null) {
          const ended = await tx.screenShareEvent.updateMany({
            where: { id: prior.id, endedAt: null },
            data: { endedAt: now, endReason: 'taken_over' },
          });
          if (ended.count !== 1) {
            // Lost the race for this slot — refuse deterministically.
            throw anotherParticipantSharing();
          }
          replacedShareEventId = prior.id;
          await this.appendEvent(tx, principal, state, session, {
            eventType: 'STOPPED',
            targetParticipantId: prior.targetParticipantId,
            targetResolvedIdentityKey: prior.targetResolvedIdentityKey,
            endedAt: now,
            endReason: 'taken_over',
            activeShareEventId: prior.id,
            correlationId,
          });
        }
      }

      // Create the new active share row.
      const startedEvent = await this.appendEvent(tx, principal, state, session, {
        eventType: takeover ? 'TAKEN_OVER' : 'STARTED',
        targetParticipantId: presenter.id,
        targetResolvedIdentityKey: principal.resolvedIdentityKey,
        contentType,
        startedAt: now,
        ...(replacedShareEventId !== null
          ? { activeShareEventId: replacedShareEventId }
          : {}),
        correlationId,
      });

      // Guarded compare-and-set on the single-slot active pointer.
      const cas = await tx.screenShareState.updateMany({
        where: {
          id: state.id,
          activeShareEventId: takeover ? replacedShareEventId : null,
        },
        data: { activeShareEventId: startedEvent.id },
      });
      if (cas.count !== 1) {
        // Another writer won the slot — refuse this start deterministically.
        throw anotherParticipantSharing();
      }
      return { startedEvent, replacedShareEventId };
    });

    // Audit (outside the row transaction is fine — the recorder is its own port).
    if (takeover) {
      await this.audit.record(
        ScreenShareEvents.stopped({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          mediaSessionId: session.id,
          endReason: 'taken_over',
          shareEventId: result.replacedShareEventId ?? '',
          correlationId,
        }),
      );
      await this.audit.record(
        ScreenShareEvents.takenOver({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          mediaSessionId: session.id,
          contentType,
          shareEventId: result.startedEvent.id,
          replacedShareEventId: result.replacedShareEventId ?? '',
          correlationId,
        }),
      );
    } else {
      await this.audit.record(
        ScreenShareEvents.started({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          mediaSessionId: session.id,
          contentType,
          shareEventId: result.startedEvent.id,
          correlationId,
        }),
      );
    }

    // Auto-spotlight on share (FR-018) — no-op until US4 wires the hook.
    await this.maybeAutoSpotlight(principal, state, session, presenter, correlationId);

    // Publish the realtime deltas.
    this.realtime.shareStarted(
      meetingId,
      toShareStartedPayload({
        meetingId,
        shareEventId: result.startedEvent.id,
        presenter,
        contentType,
        startedAt: now,
        replacedShareEventId: result.replacedShareEventId,
      }),
    );
    await this.publishShareState(principal, meetingId, session);

    return toStartShareResponse({
      shareEventId: result.startedEvent.id,
      presenterParticipantId: presenter.id,
      contentType,
      startedAt: now,
      mediaToken: minted.token,
      serverUrl: minted.serverUrl,
      replacedShareEventId: result.replacedShareEventId,
    });
  }

  /**
   * Stop a share (US1, US2). A presenter stops only their own active share; a
   * host stops any (host override wins). Idempotent — already stopped → no-op.
   */
  async stopShare(
    sessionToken: string,
    meetingId: string,
    shareEventId: string | undefined,
    correlationId: string,
    endReasonOverride?: string,
  ): Promise<void> {
    const principal = await this.resolvePrincipal(sessionToken);
    // A token whose meeting does not match the path is a wrong-meeting / cross-org
    // attempt → NOT_FOUND (the share is not visible). The genuine idempotent no-op
    // is the token's OWN meeting having nothing active (handled below).
    if (principal.meetingId !== meetingId) throw notFound();
    const meeting = await this.findMeeting(principal);
    if (meeting === null) throw notFound();
    const session = await this.findSession(principal);
    if (session === null) return;
    const state = await this.findState(session.id);
    if (state === null) return;

    // Resolve the target active share row.
    const target = await this.resolveStopTarget(principal, state, shareEventId);
    if (target === null) return; // nothing active to stop → idempotent no-op

    // Authorization: presenter (own) OR host (any). A non-host stopping another's
    // share is a default-deny refusal (recorded).
    const isOwn = target.targetResolvedIdentityKey === principal.resolvedIdentityKey;
    if (!principal.isHostToken && !isOwn) {
      await this.audit.record(
        ScreenShareEvents.startDenied({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          meetingId,
          reason: 'stop_not_permitted',
          correlationId,
        }),
      );
      throw shareNotPermitted();
    }

    const endReason =
      endReasonOverride ??
      (principal.isHostToken && !isOwn ? 'host_stopped' : 'presenter_stopped');
    const now = new Date();

    const ended = await this.prisma.$transaction(async (tx) => {
      const result = await tx.screenShareEvent.updateMany({
        where: { id: target.id, endedAt: null },
        data: { endedAt: now, endReason },
      });
      if (result.count !== 1) return false; // already stopped → idempotent
      await tx.screenShareState.updateMany({
        where: { id: state.id, activeShareEventId: target.id },
        data: { activeShareEventId: null },
      });
      await this.appendEvent(tx, principal, state, session, {
        eventType: 'STOPPED',
        targetParticipantId: target.targetParticipantId,
        targetResolvedIdentityKey: target.targetResolvedIdentityKey,
        endedAt: now,
        endReason,
        activeShareEventId: target.id,
        correlationId,
      });
      return true;
    });
    if (!ended) return; // idempotent

    await this.audit.record(
      ScreenShareEvents.stopped({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        mediaSessionId: session.id,
        endReason,
        shareEventId: target.id,
        correlationId,
      }),
    );

    // Resolve the spotlight if the stopped presenter was spotlighted (FR-020).
    await this.resolveSpotlightOnEnd(principal, state, session, target, correlationId);

    this.realtime.shareStopped(meetingId, { shareEventId: target.id, endReason });
    await this.publishShareState(principal, meetingId, session);
  }

  // --- US2: host permission control ------------------------------------------

  /** Host sets the general permission mode (FR-007). Recorded before/after. */
  async setPolicy(
    sessionToken: string,
    meetingId: string,
    permissionMode: SharePermissionMode,
    correlationId: string,
  ): Promise<import('./dto/screen-share.dto.js').SharePolicyDto> {
    const principal = await this.resolvePrincipal(sessionToken);
    if (principal.meetingId !== meetingId) throw notFound();
    const session = await this.requireLiveSession(principal);
    const state = await this.ensureState(principal, session);

    if (!principal.isHostToken) {
      await this.recordPermissionDenied(principal, state, session, 'policy', correlationId);
      throw sharePermissionDenied();
    }

    const previousMode = state.permissionMode as SharePermissionMode;
    const changedAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.screenShareState.updateMany({
        where: { id: state.id, permissionMode: previousMode },
        data: { permissionMode },
      });
      await this.appendEvent(tx, principal, state, session, {
        eventType: 'POLICY_CHANGED',
        previousValue: { permissionMode: previousMode },
        newValue: { permissionMode },
        correlationId,
      });
    });

    await this.audit.record(
      ScreenShareEvents.policyChanged({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        mediaSessionId: session.id,
        previousMode,
        newMode: permissionMode,
        correlationId,
      }),
    );
    await this.publishShareState(principal, meetingId, session);

    return {
      meetingId,
      permissionMode,
      previousPermissionMode: previousMode,
      changedByActor: `host:${principal.accountId ?? ''}`,
      changedAt: changedAt.toISOString(),
      correlationId,
    };
  }

  /** Host grants a participant standing share permission (FR-007). */
  async grantPermission(
    sessionToken: string,
    meetingId: string,
    participantId: string,
    correlationId: string,
  ): Promise<import('./dto/screen-share.dto.js').SharePermissionGrantDto> {
    const principal = await this.resolvePrincipal(sessionToken);
    if (principal.meetingId !== meetingId) throw notFound();
    const session = await this.requireLiveSession(principal);
    const state = await this.ensureState(principal, session);

    if (!principal.isHostToken) {
      await this.recordPermissionDenied(principal, state, session, 'grant', correlationId);
      throw sharePermissionDenied();
    }

    const participant = await this.findParticipantInSession(session.id, participantId);
    if (participant === null) throw notFound();

    const now = new Date();
    await this.prisma.screenShareGrant.upsert({
      where: {
        screenShareStateId_resolvedIdentityKey: {
          screenShareStateId: state.id,
          resolvedIdentityKey: participant.resolvedIdentityKey,
        },
      },
      create: {
        organizationId: principal.organizationId,
        screenShareStateId: state.id,
        resolvedIdentityKey: participant.resolvedIdentityKey,
        participantId: participant.id,
        grantedByAccountId: principal.accountId ?? '',
      },
      update: {
        revokedAt: null,
        revokedByAccountId: null,
        grantedByAccountId: principal.accountId ?? '',
        grantedAt: now,
      },
    });
    await this.prisma.$transaction(async (tx) => {
      await this.appendEvent(tx, principal, state, session, {
        eventType: 'PERMISSION_GRANTED',
        targetParticipantId: participant.id,
        targetResolvedIdentityKey: participant.resolvedIdentityKey,
        correlationId,
      });
    });

    await this.audit.record(
      ScreenShareEvents.permissionGranted({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        participantId: participant.id,
        correlationId,
      }),
    );
    await this.publishShareState(principal, meetingId, session);

    return {
      meetingId,
      participantId: participant.id,
      resolvedIdentityKey: participant.resolvedIdentityKey,
      grantedByActor: `host:${principal.accountId ?? ''}`,
      grantedAt: now.toISOString(),
      revokedAt: null,
      correlationId,
    };
  }

  /** Host revokes a participant's permission + stops a clearly-revoked in-progress share. */
  async revokePermission(
    sessionToken: string,
    meetingId: string,
    participantId: string,
    correlationId: string,
  ): Promise<import('./dto/screen-share.dto.js').SharePermissionGrantDto> {
    const principal = await this.resolvePrincipal(sessionToken);
    if (principal.meetingId !== meetingId) throw notFound();
    const session = await this.requireLiveSession(principal);
    const state = await this.ensureState(principal, session);

    if (!principal.isHostToken) {
      await this.recordPermissionDenied(principal, state, session, 'revoke', correlationId);
      throw sharePermissionDenied();
    }

    const participant = await this.findParticipantInSession(session.id, participantId);
    if (participant === null) throw notFound();

    const grant = await this.prisma.screenShareGrant.findUnique({
      where: {
        screenShareStateId_resolvedIdentityKey: {
          screenShareStateId: state.id,
          resolvedIdentityKey: participant.resolvedIdentityKey,
        },
      },
    });
    const now = new Date();
    if (grant !== null && grant.revokedAt === null) {
      await this.prisma.screenShareGrant.update({
        where: { id: grant.id },
        data: { revokedAt: now, revokedByAccountId: principal.accountId },
      });
    }
    await this.prisma.$transaction(async (tx) => {
      await this.appendEvent(tx, principal, state, session, {
        eventType: 'PERMISSION_REVOKED',
        targetParticipantId: participant.id,
        targetResolvedIdentityKey: participant.resolvedIdentityKey,
        correlationId,
      });
    });

    await this.audit.record(
      ScreenShareEvents.permissionRevoked({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        participantId: participant.id,
        correlationId,
      }),
    );

    // Stop a clearly-revoked in-progress share by that participant (FR-007).
    const active = await this.prisma.screenShareEvent.findFirst({
      where: {
        screenShareStateId: state.id,
        endedAt: null,
        eventType: { in: ['STARTED', 'TAKEN_OVER'] },
        targetResolvedIdentityKey: participant.resolvedIdentityKey,
      },
    });
    if (active !== null) {
      await this.stopActiveShare(principal, state, session, active, 'permission_revoked', correlationId);
    }

    await this.publishShareState(principal, meetingId, session);

    return {
      meetingId,
      participantId: participant.id,
      resolvedIdentityKey: participant.resolvedIdentityKey,
      grantedByActor: `host:${principal.accountId ?? ''}`,
      grantedAt: (grant?.grantedAt ?? now).toISOString(),
      revokedAt: now.toISOString(),
      correlationId,
    };
  }

  // --- shared seams reused by request/permission/spotlight services ----------

  /** Resolve a `guest_session` or `meeting_host` token to a share principal (R6). */
  async resolvePrincipal(token: string): Promise<SharePrincipal> {
    const guest = await this.tokens.verifyGuestSessionToken(token);
    if (guest !== null) {
      const identity = await this.prisma.guestIdentity.findUnique({
        where: { id: guest.sub },
      });
      if (identity === null || identity.organizationId !== guest.org) {
        throw invalidToken();
      }
      const meetingId = await this.meetingIdFromRef(guest.org, guest.meetingRef);
      return {
        organizationId: guest.org,
        meetingId,
        occurrenceId: occurrenceRefOrNull(guest.meetingRef, meetingId),
        resolvedIdentityKey: `guest:${identity.id}`,
        accountId: null,
        claimedDisplayName: identity.displayName,
        isHostToken: false,
        auditActor: { actorType: 'GUEST', actorGuestId: identity.id },
      };
    }

    const host = await this.tokens.verifyMeetingJoinToken(token, 'HOST');
    if (host !== null) {
      const meeting = await this.prisma.meeting.findUnique({
        where: { id: host.mid },
      });
      if (meeting === null || meeting.organizationId !== host.org) {
        throw invalidToken();
      }
      const account = await this.prisma.account.findUnique({
        where: { id: meeting.hostAccountId },
      });
      return {
        organizationId: host.org,
        meetingId: meeting.id,
        occurrenceId: host.oid ?? null,
        resolvedIdentityKey: `acct:${meeting.hostAccountId}`,
        accountId: meeting.hostAccountId,
        claimedDisplayName: account?.displayName ?? 'Host',
        isHostToken: true,
        auditActor: { actorType: 'ACCOUNT', actorAccountId: meeting.hostAccountId },
      };
    }

    throw invalidToken();
  }

  /** Find the active MediaSession for the principal's meeting (occurrence-scoped). */
  async findSession(principal: SharePrincipal): Promise<MediaSession | null> {
    return this.prisma.mediaSession.findFirst({
      where: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        occurrenceId: principal.occurrenceId,
      },
      orderBy: { startedAt: 'desc' },
    });
  }

  /** The 1:1 share state for a session (null until first share action). */
  async findState(mediaSessionId: string): Promise<ScreenShareState | null> {
    return this.prisma.screenShareState.findUnique({
      where: { mediaSessionId },
    });
  }

  /** Lazily create the ScreenShareState (idempotent on mediaSessionId @unique). */
  async ensureState(
    principal: SharePrincipal,
    session: MediaSession,
  ): Promise<ScreenShareState> {
    const existing = await this.findState(session.id);
    if (existing !== null) return existing;
    const policy = await this.templatePolicy.defaultPolicyFor(principal.meetingId);
    try {
      const created = await this.prisma.screenShareState.create({
        data: {
          organizationId: principal.organizationId,
          mediaSessionId: session.id,
          permissionMode: policy.permissionMode,
          maxConcurrentShares: this.env.screenShareMaxConcurrent,
          autoSpotlightOnShare: this.env.screenShareAutoSpotlight,
        },
      });
      // Seed any template pre-grants (011 seam; no-op for the host-only default).
      for (const key of policy.preGrants ?? []) {
        await this.prisma.screenShareGrant.upsert({
          where: {
            screenShareStateId_resolvedIdentityKey: {
              screenShareStateId: created.id,
              resolvedIdentityKey: key,
            },
          },
          create: {
            organizationId: principal.organizationId,
            screenShareStateId: created.id,
            resolvedIdentityKey: key,
            grantedByAccountId: 'template',
          },
          update: { revokedAt: null },
        });
      }
      return created;
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        const row = await this.findState(session.id);
        if (row !== null) return row;
      }
      throw err;
    }
  }

  /** Does the identity hold an active (non-revoked) standing grant? */
  async hasActiveGrant(
    screenShareStateId: string,
    resolvedIdentityKey: string,
  ): Promise<boolean> {
    const grant = await this.prisma.screenShareGrant.findUnique({
      where: {
        screenShareStateId_resolvedIdentityKey: {
          screenShareStateId,
          resolvedIdentityKey,
        },
      },
    });
    return grant !== null && grant.revokedAt === null;
  }

  /** A participant row by resolved identity key (the presenter / target). */
  async findRow(
    mediaSessionId: string,
    resolvedIdentityKey: string,
  ): Promise<ParticipantMediaState | null> {
    return this.prisma.participantMediaState.findUnique({
      where: {
        mediaSessionId_resolvedIdentityKey: { mediaSessionId, resolvedIdentityKey },
      },
    });
  }

  /** A participant row by id (for projecting presenter/requester display name). */
  async findParticipantById(
    id: string | null,
  ): Promise<ParticipantMediaState | null> {
    if (id === null) return null;
    return this.prisma.participantMediaState.findUnique({ where: { id } });
  }

  /** Publish a pending-request delta to the STAFF room only (the request service uses this). */
  publishShareRequest(
    meetingId: string,
    payload: import('./dto/session-events.dto.js').ShareRequestPayload,
  ): void {
    this.realtime.shareRequest(meetingId, payload);
  }

  /** Publish the committed share-state delta to the whole room. */
  async publishShareState(
    principal: SharePrincipal,
    meetingId: string,
    session: MediaSession,
  ): Promise<void> {
    const state = await this.findState(session.id);
    const recordingState = await this.recording.recordingStateFor(meetingId);
    const activeEvent =
      state?.activeShareEventId != null
        ? await this.prisma.screenShareEvent.findFirst({
            where: {
              id: state.activeShareEventId,
              organizationId: principal.organizationId,
            },
          })
        : null;
    const activeShare =
      activeEvent !== null && activeEvent.endedAt === null
        ? toActiveShare(
            activeEvent,
            await this.findParticipantById(activeEvent.targetParticipantId),
          )
        : null;
    this.realtime.shareState(
      meetingId,
      toShareStateDelta({
        meetingId,
        permissionMode: (state?.permissionMode ?? 'HOST_ONLY') as SharePermissionMode,
        activeShare,
        spotlightParticipantId: state?.spotlightParticipantId ?? null,
        recordingActive: recordingState.recordingActive,
      }),
    );
  }

  /**
   * T078 — end an active share whose presenter has been swept to DISCONNECTED
   * (FR-026/SC-011). Called by the reconcile sweeper with a SYSTEM actor so no
   * phantom share lingers when a presenter drops. Idempotent (guarded updateMany);
   * resolves a spotlight on that presenter sensibly (FR-020); records
   * screen_share.stopped + emits session:share_stopped. Returns whether it ended a
   * share (so the sweeper can publish the share-state delta).
   */
  async endShareForDisconnectedPresenter(
    mediaSessionId: string,
    participantId: string,
  ): Promise<boolean> {
    const state = await this.findState(mediaSessionId);
    if (state === null || state.activeShareEventId === null) return false;
    const active = await this.prisma.screenShareEvent.findFirst({
      where: {
        id: state.activeShareEventId,
        endedAt: null,
        eventType: { in: ['STARTED', 'TAKEN_OVER'] },
        targetParticipantId: participantId,
      },
    });
    if (active === null) return false;

    const session = await this.prisma.mediaSession.findUnique({
      where: { id: mediaSessionId },
    });
    if (session === null) return false;
    // The presenter dropped — the actor is the SYSTEM (sweeper), attributed to the
    // org, targeting the room. correlationId is empty (server-internal sweep).
    const principal: SharePrincipal = {
      organizationId: state.organizationId,
      meetingId: session.meetingId,
      occurrenceId: session.occurrenceId,
      resolvedIdentityKey: active.targetResolvedIdentityKey ?? '',
      accountId: null,
      claimedDisplayName: 'System',
      isHostToken: false,
      auditActor: { actorType: 'SYSTEM' },
    };
    await this.stopActiveShare(
      principal,
      state,
      session,
      active,
      'presenter_disconnected',
      '',
    );
    await this.publishShareState(principal, session.meetingId, session);
    return true;
  }

  // --- spotlight hooks (US4 wires the real spotlight service) ----------------

  /** Overridden via setter from the spotlight service (US4); no-op by default. */
  private autoSpotlightHook:
    | ((
        principal: SharePrincipal,
        state: ScreenShareState,
        session: MediaSession,
        presenter: ParticipantMediaState,
        correlationId: string,
      ) => Promise<void>)
    | null = null;
  private resolveSpotlightHook:
    | ((
        principal: SharePrincipal,
        state: ScreenShareState,
        session: MediaSession,
        endedShare: ScreenShareEvent,
        correlationId: string,
      ) => Promise<void>)
    | null = null;

  /** US4 registers the auto-spotlight + resolve-on-end hooks here (avoids a cycle). */
  registerSpotlightHooks(hooks: {
    autoSpotlight: (
      principal: SharePrincipal,
      state: ScreenShareState,
      session: MediaSession,
      presenter: ParticipantMediaState,
      correlationId: string,
    ) => Promise<void>;
    resolveOnEnd: (
      principal: SharePrincipal,
      state: ScreenShareState,
      session: MediaSession,
      endedShare: ScreenShareEvent,
      correlationId: string,
    ) => Promise<void>;
  }): void {
    this.autoSpotlightHook = hooks.autoSpotlight;
    this.resolveSpotlightHook = hooks.resolveOnEnd;
  }

  private async maybeAutoSpotlight(
    principal: SharePrincipal,
    state: ScreenShareState,
    session: MediaSession,
    presenter: ParticipantMediaState,
    correlationId: string,
  ): Promise<void> {
    if (!state.autoSpotlightOnShare || this.autoSpotlightHook === null) return;
    await this.autoSpotlightHook(principal, state, session, presenter, correlationId);
  }

  private async resolveSpotlightOnEnd(
    principal: SharePrincipal,
    state: ScreenShareState,
    session: MediaSession,
    endedShare: ScreenShareEvent,
    correlationId: string,
  ): Promise<void> {
    if (this.resolveSpotlightHook === null) return;
    // Only resolve when the stopped presenter was the spotlight target (FR-020).
    if (state.spotlightParticipantId !== endedShare.targetParticipantId) return;
    await this.resolveSpotlightHook(principal, state, session, endedShare, correlationId);
  }

  // --- internals ------------------------------------------------------------

  private async requireMeeting(principal: SharePrincipal): Promise<void> {
    const meeting = await this.findMeeting(principal);
    if (meeting === null) throw notFound();
  }

  private async findMeeting(principal: SharePrincipal) {
    return this.prisma.meeting.findFirst({
      where: { id: principal.meetingId, organizationId: principal.organizationId },
    });
  }

  /** A live MediaSession is required for a share (else 409). */
  private async requireLiveSession(
    principal: SharePrincipal,
  ): Promise<MediaSession> {
    const meeting = await this.findMeeting(principal);
    if (meeting === null) throw notFound();
    if (meeting.status === 'CANCELLED') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'MEETING_CANCELLED',
        'This meeting was cancelled',
      );
    }
    if (meeting.status === 'ENDED') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'MEETING_ENDED',
        'This meeting has ended',
      );
    }
    const session = await this.findSession(principal);
    if (session === null || session.endedAt !== null) {
      throw mediaSessionNotActive('The room is not live — sharing is meaningless');
    }
    return session;
  }

  private async countActiveShares(screenShareStateId: string): Promise<number> {
    return this.prisma.screenShareEvent.count({
      where: {
        screenShareStateId,
        endedAt: null,
        eventType: { in: ['STARTED', 'TAKEN_OVER'] },
      },
    });
  }

  private async resolveStopTarget(
    principal: SharePrincipal,
    state: ScreenShareState,
    shareEventId: string | undefined,
  ): Promise<ScreenShareEvent | null> {
    if (shareEventId !== undefined) {
      const row = await this.prisma.screenShareEvent.findFirst({
        where: {
          id: shareEventId,
          screenShareStateId: state.id,
          organizationId: principal.organizationId,
        },
      });
      if (row === null) throw notFound();
      return row.endedAt === null ? row : null;
    }
    // No id: a presenter stops their own active share; a host stops the single
    // current active share.
    if (principal.isHostToken) {
      return this.prisma.screenShareEvent.findFirst({
        where: {
          screenShareStateId: state.id,
          endedAt: null,
          eventType: { in: ['STARTED', 'TAKEN_OVER'] },
        },
        orderBy: { startedAt: 'desc' },
      });
    }
    return this.prisma.screenShareEvent.findFirst({
      where: {
        screenShareStateId: state.id,
        endedAt: null,
        eventType: { in: ['STARTED', 'TAKEN_OVER'] },
        targetResolvedIdentityKey: principal.resolvedIdentityKey,
      },
      orderBy: { startedAt: 'desc' },
    });
  }

  private async loadPendingRequests(
    screenShareStateId: string,
    organizationId: string,
  ) {
    const rows = await this.prisma.screenShareEvent.findMany({
      where: {
        screenShareStateId,
        organizationId,
        eventType: 'REQUESTED',
        requestState: 'PENDING',
      },
      orderBy: { startedAt: 'asc' },
    });
    const out = [];
    for (const row of rows) {
      out.push(
        toPendingRequest(row, await this.findParticipantById(row.targetParticipantId)),
      );
    }
    return out;
  }

  /** Append a ScreenShareEvent row inside the caller's transaction. */
  private async appendEvent(
    tx: Prisma.TransactionClient,
    principal: SharePrincipal,
    state: ScreenShareState,
    session: MediaSession,
    input: {
      eventType:
        | 'STARTED'
        | 'STOPPED'
        | 'TAKEN_OVER'
        | 'REQUESTED'
        | 'REQUEST_GRANTED'
        | 'REQUEST_DENIED'
        | 'REQUEST_CANCELLED'
        | 'PERMISSION_GRANTED'
        | 'PERMISSION_REVOKED'
        | 'POLICY_CHANGED'
        | 'SPOTLIGHT_CHANGED'
        | 'START_DENIED'
        | 'SPOTLIGHT_DENIED'
        | 'PERMISSION_DENIED';
      targetParticipantId?: string | null;
      targetResolvedIdentityKey?: string | null;
      contentType?: ShareContentType;
      startedAt?: Date;
      endedAt?: Date;
      endReason?: string;
      requestState?: string;
      previousValue?: Prisma.InputJsonValue;
      newValue?: Prisma.InputJsonValue;
      activeShareEventId?: string;
      correlationId: string;
    },
  ): Promise<ScreenShareEvent> {
    return tx.screenShareEvent.create({
      data: {
        organizationId: principal.organizationId,
        screenShareStateId: state.id,
        mediaSessionId: session.id,
        meetingId: principal.meetingId,
        eventType: input.eventType,
        actorType: principal.auditActor.actorType,
        actorAccountId:
          principal.auditActor.actorType === 'ACCOUNT'
            ? principal.auditActor.actorAccountId
            : null,
        actorGuestId:
          principal.auditActor.actorType === 'GUEST'
            ? principal.auditActor.actorGuestId
            : null,
        targetParticipantId: input.targetParticipantId ?? null,
        targetResolvedIdentityKey: input.targetResolvedIdentityKey ?? null,
        contentType: input.contentType ?? null,
        ...(input.startedAt !== undefined ? { startedAt: input.startedAt } : {}),
        endedAt: input.endedAt ?? null,
        endReason: input.endReason ?? null,
        requestState: input.requestState ?? null,
        ...(input.previousValue !== undefined
          ? { previousValue: input.previousValue }
          : {}),
        ...(input.newValue !== undefined ? { newValue: input.newValue } : {}),
        activeShareEventId: input.activeShareEventId ?? null,
        correlationId: input.correlationId,
      },
    });
  }

  /** Record a denial ScreenShareEvent row (timeline-feeding, append-only). */
  private async recordDenialEvent(
    principal: SharePrincipal,
    state: ScreenShareState,
    session: MediaSession,
    eventType: 'START_DENIED' | 'SPOTLIGHT_DENIED' | 'PERMISSION_DENIED',
    newValue: Prisma.InputJsonValue,
    correlationId: string,
  ): Promise<void> {
    await this.prisma.screenShareEvent.create({
      data: {
        organizationId: principal.organizationId,
        screenShareStateId: state.id,
        mediaSessionId: session.id,
        meetingId: principal.meetingId,
        eventType,
        actorType: principal.auditActor.actorType,
        actorAccountId:
          principal.auditActor.actorType === 'ACCOUNT'
            ? principal.auditActor.actorAccountId
            : null,
        actorGuestId:
          principal.auditActor.actorType === 'GUEST'
            ? principal.auditActor.actorGuestId
            : null,
        targetResolvedIdentityKey: principal.resolvedIdentityKey,
        newValue,
        correlationId,
      },
    });
  }

  /** Public seam for the request/permission services to append a denial row. */
  async appendDenialEvent(
    principal: SharePrincipal,
    state: ScreenShareState,
    session: MediaSession,
    eventType: 'START_DENIED' | 'SPOTLIGHT_DENIED' | 'PERMISSION_DENIED',
    newValue: Prisma.InputJsonValue,
    correlationId: string,
  ): Promise<void> {
    await this.recordDenialEvent(principal, state, session, eventType, newValue, correlationId);
  }

  /** Record a non-host host-action denial (audit + domain row). */
  private async recordPermissionDenied(
    principal: SharePrincipal,
    state: ScreenShareState,
    session: MediaSession,
    attemptedAction: string,
    correlationId: string,
  ): Promise<void> {
    await this.audit.record(
      ScreenShareEvents.permissionDenied({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        meetingId: principal.meetingId,
        attemptedAction,
        correlationId,
      }),
    );
    await this.recordDenialEvent(
      principal,
      state,
      session,
      'PERMISSION_DENIED',
      { attemptedAction },
      correlationId,
    );
  }

  /** A participant of THIS session by id (the grant/revoke target). */
  private async findParticipantInSession(
    mediaSessionId: string,
    participantId: string,
  ): Promise<ParticipantMediaState | null> {
    return this.prisma.participantMediaState.findFirst({
      where: { id: participantId, mediaSessionId },
    });
  }

  /** End a specific active share row (used by revoke / the spotlight-resolve path). */
  async stopActiveShare(
    principal: SharePrincipal,
    state: ScreenShareState,
    session: MediaSession,
    active: ScreenShareEvent,
    endReason: string,
    correlationId: string,
  ): Promise<void> {
    const now = new Date();
    const ended = await this.prisma.$transaction(async (tx) => {
      const result = await tx.screenShareEvent.updateMany({
        where: { id: active.id, endedAt: null },
        data: { endedAt: now, endReason },
      });
      if (result.count !== 1) return false;
      await tx.screenShareState.updateMany({
        where: { id: state.id, activeShareEventId: active.id },
        data: { activeShareEventId: null },
      });
      await this.appendEvent(tx, principal, state, session, {
        eventType: 'STOPPED',
        targetParticipantId: active.targetParticipantId,
        targetResolvedIdentityKey: active.targetResolvedIdentityKey,
        endedAt: now,
        endReason,
        activeShareEventId: active.id,
        correlationId,
      });
      return true;
    });
    if (!ended) return;
    await this.audit.record(
      ScreenShareEvents.stopped({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        mediaSessionId: session.id,
        endReason,
        shareEventId: active.id,
        correlationId,
      }),
    );
    await this.resolveSpotlightOnEnd(principal, state, session, active, correlationId);
    this.realtime.shareStopped(principal.meetingId, { shareEventId: active.id, endReason });
  }

  private async meetingIdFromRef(
    organizationId: string,
    meetingRef: string,
  ): Promise<string> {
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: meetingRef, organizationId },
      select: { id: true },
    });
    if (meeting !== null) return meeting.id;
    const occurrence = await this.prisma.meetingOccurrence.findFirst({
      where: { id: meetingRef, organizationId },
      select: { meetingId: true },
    });
    if (occurrence !== null) return occurrence.meetingId;
    throw invalidToken();
  }
}

function invalidToken(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'INVALID_TOKEN',
    'The session token is not valid',
  );
}

function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
}

function shareNotPermitted(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'SHARE_NOT_PERMITTED',
    'You are not permitted to share now',
  );
}

function sharePermissionDenied(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'SHARE_PERMISSION_DENIED',
    'This is a host-only control',
  );
}

function anotherParticipantSharing(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'ANOTHER_PARTICIPANT_SHARING',
    'Someone else is sharing',
  );
}

function mediaSessionNotActive(message: string): AppException {
  return new AppException(HttpStatus.CONFLICT, 'MEDIA_SESSION_NOT_ACTIVE', message);
}

function occurrenceRefOrNull(meetingRef: string, meetingId: string): string | null {
  return meetingRef !== meetingId ? meetingRef : null;
}
