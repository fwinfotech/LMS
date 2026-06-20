import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type {
  LobbyArrival,
  Meeting,
  MeetingOccurrence,
  MediaSession,
  ParticipantMediaState,
  PrismaClient,
} from '@repo/database';
import { MediaParticipantRole, Prisma } from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { ConsentEvents } from '../audit/consent-events.js';
import { CrisisEvents } from '../audit/crisis-events.js';
import { MediaEvents, type MediaActor } from '../audit/media-events.js';
import { IdentityVerificationEvents } from '../verified-identity/identity-verification-events.js';
import { TokenService } from '../auth/token.service.js';
import { AppException } from '../common/app.exception.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import type {
  MediaParticipantRoleWire,
  MediaQualityLevelWire,
  MediaTokenResponseDto,
} from './dto/media-access.dto.js';
import type {
  RosterEntryDto,
  SessionRoomDto,
} from './dto/session-room.dto.js';
import {
  JOIN_CONSENT_GATE_PORT,
  type JoinConsentGatePort,
} from './join-consent-gate.port.js';
import {
  JOIN_IDENTITY_GATE_PORT,
  type JoinIdentityGatePort,
} from './join-identity-gate.port.js';
import {
  CRISIS_READINESS_GATE_PORT,
  type CrisisReadinessGatePort,
} from './crisis-readiness-gate.port.js';
import {
  MEDIA_CAPACITY_PORT,
  type MediaCapacityPort,
} from './media-capacity.port.js';
import {
  MEDIA_SERVER_PORT,
  type MediaServerPort,
} from './media-server.port.js';
import {
  capabilitiesFor,
  grantFor,
  meetingLayoutToMode,
  resolveParticipantRole,
  toRosterEntry,
  toSessionRoom,
} from './media.mappers.js';
import {
  SESSION_REALTIME_PORT,
  type SessionRealtimePort,
} from './session-realtime.port.js';
import {
  TELEMETRY_PORT,
  type TelemetryPort,
} from './telemetry.port.js';
import {
  PRESENCE_SEGMENT_PORT,
  type PresenceSegmentPort,
} from './presence-segment.port.js';
import {
  HOST_ROLE_PORT,
  type HostRolePort,
} from './host-role.port.js';

/** A verified session principal resolved from a guest_session/meeting_host token (R6). */
interface ResolvedPrincipal {
  organizationId: string;
  meetingId: string;
  occurrenceId: string | null;
  resolvedIdentityKey: string;
  accountId: string | null;
  guestIdentityId: string | null;
  claimedDisplayName: string;
  isHostToken: boolean;
  auditActor: MediaActor;
}

/**
 * T028/T036/T037/T047 — the media-access service (US6/US1/US2/US3). Owns the
 * PUBLIC media path: it verifies the feature-002 `guest_session`/`meeting_host`
 * session token IN-HANDLER (R6) and scopes by the token's `org` claim via the
 * RAW PrismaClient (never the request-scoped TenantPrismaService — guests have no
 * @OrgScoped member request). A media credential is minted ONLY for an identity
 * whose latest LobbyArrival is ADMITTED (default-deny; consumes 003's handoff).
 */
@Injectable()
export class MediaService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly tokens: TokenService,
    private readonly audit: AuditRecorder,
    @Inject(MEDIA_SERVER_PORT) private readonly mediaServer: MediaServerPort,
    @Inject(MEDIA_CAPACITY_PORT) private readonly capacity: MediaCapacityPort,
    @Inject(SESSION_REALTIME_PORT) private readonly realtime: SessionRealtimePort,
    @Inject(TELEMETRY_PORT) private readonly telemetry: TelemetryPort,
    @Inject(JOIN_CONSENT_GATE_PORT)
    private readonly joinConsentGate: JoinConsentGatePort,
    // Feature 029 — the additive NO-ADMIT-WITHOUT-VERIFIED-IDENTITY gate (US1/FR-001). A
    // meeting carrying an IDENTITY_CHECK required step refuses a media credential for any
    // subject without a standing VERIFIED IdentityVerification. The safe default ALLOWS (a
    // meeting without an IDENTITY_CHECK step is NOT gated); 029 rebinds it to the real adapter.
    @Inject(JOIN_IDENTITY_GATE_PORT)
    private readonly joinIdentityGate: JoinIdentityGatePort,
    // Feature 031 — the additive CRISIS-READINESS gate (the JOIN_IDENTITY_GATE precedent). A
    // THERAPY-template meeting (carrying LOCATION + EMERGENCY_CONTACT steps) BLOCKS a participant
    // mintToken until BOTH are captured; the host token is NEVER gated; a meeting without those
    // steps is NEVER gated. The safe default ALLOWS; 031 rebinds it to the real adapter.
    @Inject(CRISIS_READINESS_GATE_PORT)
    private readonly crisisReadinessGate: CrisisReadinessGatePort,
    @Inject(PRESENCE_SEGMENT_PORT)
    private readonly presenceSegments: PresenceSegmentPort,
    // Feature 028 — the meetings-owned host-grant read-model (US4). A promoted co-host /
    // transferred primary host resolves to HOST here without a meetings↔media import cycle
    // (the HOST_ROLE_PORT seam; the safe default returns false). See host-role.port.ts.
    @Inject(HOST_ROLE_PORT) private readonly hostRole: HostRolePort,
  ) {}

  /**
   * Mint (or re-mint) a short-lived, role-scoped media credential for the
   * caller's ADMITTED arrival, creating/refreshing the ParticipantMediaState row
   * (→ CONNECTING). Default-deny: a never-admitted identity is refused
   * NOT_ADMITTED (recorded); a terminal meeting → MEETING_ENDED/CANCELLED; a
   * configured cap → MEDIA_CAPACITY_REACHED (all recorded media.access_refused).
   */
  async mintToken(
    sessionToken: string,
    deviceLabel: string | undefined,
    correlationId: string,
  ): Promise<MediaTokenResponseDto> {
    const principal = await this.resolvePrincipal(sessionToken);
    const { meeting, occurrence } = await this.loadMeeting(
      principal,
      correlationId,
    );
    const arrival = await this.requireAdmitted(principal, correlationId);

    // Feature 012 join gate (additive): after admission (003), the latest effective
    // version of every required consent policy must be accepted or the credential is
    // DENIED (default-deny, 403 CONSENT_REQUIRED + consent.join_denied) BEFORE any mint.
    // The no-required-consent path (and the safe-default adapter) returns ALLOWED.
    await this.requireConsent(principal, correlationId);

    // Feature 029 NO-ADMIT-WITHOUT-VERIFIED-IDENTITY gate (additive): after consent, a meeting
    // carrying an IDENTITY_CHECK required step must have a standing VERIFIED IdentityVerification
    // for this subject or the credential is DENIED (default-deny, 403 IDENTITY_REQUIRED +
    // identity_verification.join_denied) BEFORE any mint. The no-IDENTITY_CHECK path (and the
    // safe-default adapter) returns ALLOWED, so existing meetings are unaffected.
    await this.requireVerifiedIdentity(principal, correlationId);

    // Feature 031 CRISIS-READINESS gate (additive): after identity, a THERAPY-template meeting
    // carrying LOCATION + EMERGENCY_CONTACT required steps must have BOTH captured for a
    // PARTICIPANT or the credential is DENIED (default-deny, 403 CRISIS_SAFETY_REQUIRED +
    // crisis.readiness_blocked) BEFORE any mint. The HOST token is NEVER gated (the clinician must
    // join to triage); a meeting WITHOUT those steps (and the safe-default adapter) returns ALLOWED.
    await this.requireCrisisReadiness(principal, correlationId);

    const role = await this.effectiveRole(arrival, principal);

    const session = await this.ensureSession(principal, meeting, occurrence);

    // Capacity + row upsert inside one transaction (FR-028/C2).
    const row = await this.prisma.$transaction(async (tx) => {
      await this.assertCapacity(tx, principal, session.id, correlationId);
      return this.upsertConnecting(tx, principal, session.id, arrival, role, deviceLabel);
    });

    const minted = await this.mediaServer.mintToken({
      roomName: session.roomName,
      identity: principal.resolvedIdentityKey,
      displayName: principal.claimedDisplayName,
      participantRole: role,
      ttlSec: this.env.mediaTokenTtlSec,
    });

    await this.prisma.participantMediaState.update({
      where: { id: row.id },
      data: {
        credentialIssuedAt: new Date(),
        credentialExpiresAt: minted.expiresAt,
      },
    });

    await this.audit.record(
      MediaEvents.credentialIssued({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        mediaSessionId: session.id,
        participantRole: role,
        correlationId,
      }),
    );
    this.telemetry.recordReconnect({
      meetingId: meeting.id,
      mediaSessionId: session.id,
      participantId: row.id,
      kind: 'issued',
    });

    return {
      mediaToken: minted.token,
      roomName: session.roomName,
      serverUrl: minted.serverUrl,
      participantRole: role as MediaParticipantRoleWire,
      capabilities: capabilitiesFor(role),
      expiresAt: minted.expiresAt.toISOString(),
      mediaSessionId: session.id,
      mode: session.mode as MediaTokenResponseDto['mode'],
    };
  }

  /**
   * Transparent renewal for a still-entitled, still-connected participant
   * (FR-025): re-verify admission + connection, re-mint with a fresh short TTL.
   * NOT re-audited unless the role scope changes (C8).
   */
  async renewToken(
    sessionToken: string,
    correlationId: string,
  ): Promise<MediaTokenResponseDto> {
    const principal = await this.resolvePrincipal(sessionToken);
    const { meeting, occurrence } = await this.loadMeeting(
      principal,
      correlationId,
    );
    const arrival = await this.requireAdmitted(principal, correlationId);
    const session = await this.findSession(principal, meeting, occurrence);
    if (session === null) {
      throw invalidMediaState('No active media session — mint a token first');
    }
    const row = await this.prisma.participantMediaState.findUnique({
      where: {
        mediaSessionId_resolvedIdentityKey: {
          mediaSessionId: session.id,
          resolvedIdentityKey: principal.resolvedIdentityKey,
        },
      },
    });
    if (row === null || row.connectionState === 'DISCONNECTED') {
      throw invalidMediaState('Not connected — cannot renew');
    }

    const role = await this.effectiveRole(arrival, principal);
    const minted = await this.mediaServer.mintToken({
      roomName: session.roomName,
      identity: principal.resolvedIdentityKey,
      displayName: principal.claimedDisplayName,
      participantRole: role,
      ttlSec: this.env.mediaTokenTtlSec,
    });
    await this.prisma.participantMediaState.update({
      where: { id: row.id },
      data: {
        credentialIssuedAt: new Date(),
        credentialExpiresAt: minted.expiresAt,
        lastSeenAt: new Date(),
      },
    });
    // Re-audit ONLY if the role scope changed (C8).
    if (row.participantRole !== role) {
      await this.prisma.participantMediaState.update({
        where: { id: row.id },
        data: { participantRole: role },
      });
      await this.audit.record(
        MediaEvents.credentialIssued({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          mediaSessionId: session.id,
          participantRole: role,
          correlationId,
        }),
      );
    }

    return {
      mediaToken: minted.token,
      roomName: session.roomName,
      serverUrl: minted.serverUrl,
      participantRole: role as MediaParticipantRoleWire,
      capabilities: capabilitiesFor(role),
      expiresAt: minted.expiresAt.toISOString(),
      mediaSessionId: session.id,
      mode: session.mode as MediaTokenResponseDto['mode'],
    };
  }

  /** The participant's authoritative room view: mode, self role, live roster. */
  async getRoom(
    sessionToken: string,
    meetingId: string,
  ): Promise<SessionRoomDto> {
    const principal = await this.resolvePrincipal(sessionToken);
    if (principal.meetingId !== meetingId) throw notFound();
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: meetingId, organizationId: principal.organizationId },
    });
    if (meeting === null) throw notFound();

    const session = await this.findSessionByMeeting(principal);
    const roster = session !== null ? await this.loadRoster(session.id) : [];
    const arrival = await this.findLatestArrival(principal);
    const selfRole = await this.effectiveRole(arrival, principal);
    const cap = await this.capacity.capacityFor(meeting.id);
    return toSessionRoom({
      meetingId,
      session,
      defaultMode: meetingLayoutToMode(meeting.layoutMode),
      selfRole,
      roster,
      capacity: cap,
    });
  }

  /**
   * Connect-confirmation + liveness (FR-001/FR-017/FR-033): guarded
   * `CONNECTING → CONNECTED` (default) or `CONNECTED ↔ RECONNECTING` (transient
   * drop reflected without a re-mint). High-frequency, self-only — telemetry, no
   * audit (C8). 409 INVALID_MEDIA_STATE on a DISCONNECTED/terminal row.
   */
  async confirmConnected(
    sessionToken: string,
    meetingId: string,
    input: {
      connectionState?: 'CONNECTED' | 'RECONNECTING';
      hasMicCapability?: boolean;
    },
  ): Promise<RosterEntryDto> {
    const principal = await this.resolvePrincipal(sessionToken);
    if (principal.meetingId !== meetingId) throw notFound();
    const session = await this.findSessionByMeeting(principal);
    if (session === null) throw notFound();
    const row = await this.findRow(session.id, principal.resolvedIdentityKey);
    if (row === null) throw notFound();
    if (row.connectionState === 'DISCONNECTED') {
      throw invalidMediaState('Participant has disconnected — must mint a token first');
    }

    const target = input.connectionState ?? 'CONNECTED';
    const wasConnected = row.connectionState === 'CONNECTED';
    const updated = await this.prisma.participantMediaState.update({
      where: { id: row.id },
      data: {
        connectionState: target,
        lastSeenAt: new Date(),
        ...(input.hasMicCapability !== undefined
          ? { hasMicCapability: input.hasMicCapability }
          : {}),
      },
    });
    const entry = toRosterEntry(updated);

    // First CONNECTED ⇒ a new live roster member (participant_joined); a
    // reconnect-state flip ⇒ participant_state (FR-005/FR-007/FR-017).
    if (target === 'CONNECTED' && !wasConnected) {
      // Feature 013 — open a present interval for the segment-sum ledger (idempotent:
      // the recorder no-ops when an open segment already exists, so a transient
      // RECONNECTING→CONNECTED flip with a still-open segment is not double-opened; a
      // CONNECTED after a sweeper DROPPED close opens a fresh interval, the reconnect).
      await this.presenceSegments.openSegment({
        mediaSessionId: session.id,
        meetingId,
        organizationId: principal.organizationId,
        resolvedIdentityKey: principal.resolvedIdentityKey,
        accountId: updated.accountId,
        guestIdentityId: updated.guestIdentityId,
        participantId: updated.id,
        startedAt: new Date(),
      });
      this.realtime.participantJoined(meetingId, entry);
      this.telemetry.recordReconnect({
        meetingId,
        mediaSessionId: session.id,
        participantId: updated.id,
        kind: 'connect',
      });
    } else {
      this.realtime.participantState(meetingId, this.stateDelta(updated));
      this.telemetry.recordReconnect({
        meetingId,
        mediaSessionId: session.id,
        participantId: updated.id,
        kind: 'reconnect',
      });
    }
    return entry;
  }

  /**
   * Self-state update (FR-004/FR-006): resolve ONLY the caller's row from the
   * token identity (never a participantId), apply self-only fields, re-emit a
   * participant_state delta, emit PII-free telemetry. NO audit (C8). An OBSERVER
   * attempting to publish (cameraOn:true / micMuted:false) → 409 (cannot publish).
   */
  async updateSelf(
    sessionToken: string,
    meetingId: string,
    input: {
      micMuted?: boolean;
      cameraOn?: boolean;
      audioFirst?: boolean;
      qualityLevel?: MediaQualityLevelWire;
      noiseSuppression?: boolean;
    },
  ): Promise<RosterEntryDto> {
    const principal = await this.resolvePrincipal(sessionToken);
    if (principal.meetingId !== meetingId) throw notFound();
    const session = await this.findSessionByMeeting(principal);
    if (session === null) throw notFound();
    const row = await this.findRow(session.id, principal.resolvedIdentityKey);
    if (row === null) throw notFound();
    if (row.connectionState === 'DISCONNECTED') {
      throw notFound();
    }
    if (
      row.participantRole === MediaParticipantRole.OBSERVER &&
      (input.cameraOn === true || input.micMuted === false)
    ) {
      throw invalidMediaState('Observers cannot publish media');
    }
    // Feature 027 — a self-unmute is REFUSED while a host force-mute is in effect
    // (FR-002): forceMutedAt is SEPARATE from micMuted so a self-unmute cannot clear
    // a host mute. The host lifts it via the moderation unmute endpoint. 409 FORCE_MUTED.
    if (input.micMuted === false && row.forceMutedAt !== null) {
      throw forceMuted();
    }

    const data: Prisma.ParticipantMediaStateUpdateInput = { lastSeenAt: new Date() };
    if (input.micMuted !== undefined) data.micMuted = input.micMuted;
    if (input.cameraOn !== undefined) data.cameraOn = input.cameraOn;
    if (input.audioFirst !== undefined) data.audioFirst = input.audioFirst;
    if (input.qualityLevel !== undefined) data.qualityLevel = input.qualityLevel;
    // noiseSuppression is a client-applied preference; not persisted as a column
    // (no schema field) — it round-trips on the DTO and is honored client-side.

    const updated = await this.prisma.participantMediaState.update({
      where: { id: row.id },
      data,
    });
    this.realtime.participantState(meetingId, this.stateDelta(updated));
    // PII-free state-change + quality telemetry (FR-032).
    for (const field of Object.keys(input)) {
      if (input[field as keyof typeof input] === undefined) continue;
      this.telemetry.recordStateChange({
        meetingId,
        mediaSessionId: session.id,
        participantId: updated.id,
        field,
      });
    }
    if (input.qualityLevel !== undefined || input.audioFirst !== undefined) {
      this.telemetry.recordQuality({
        meetingId,
        mediaSessionId: session.id,
        participantId: updated.id,
        qualityLevel: updated.qualityLevel,
        audioFirst: updated.audioFirst,
      });
    }
    return toRosterEntry(updated);
  }

  /**
   * Clean leave (FR-027): guarded transition to DISCONNECTED (leftAt), set
   * ParticipantMediaState.droppedAt AND the corresponding LobbyArrival.droppedAt
   * (R9 — so a return is treated by 003's re-admission rule), emit participant_left
   * + leave telemetry. Idempotent (already gone → no-op). NO audit (routine).
   */
  async leave(sessionToken: string, meetingId: string): Promise<void> {
    const principal = await this.resolvePrincipal(sessionToken);
    if (principal.meetingId !== meetingId) return; // idempotent no-op
    const session = await this.findSessionByMeeting(principal);
    if (session === null) return;
    const row = await this.findRow(session.id, principal.resolvedIdentityKey);
    if (row === null || row.connectionState === 'DISCONNECTED') return;

    const now = new Date();
    const transitioned = await this.prisma.$transaction(async (tx) => {
      const result = await tx.participantMediaState.updateMany({
        where: { id: row.id, connectionState: { not: 'DISCONNECTED' } },
        data: { connectionState: 'DISCONNECTED', leftAt: now, droppedAt: now },
      });
      if (result.count !== 1) return false;
      if (row.lobbyArrivalId !== null) {
        await tx.lobbyArrival.updateMany({
          where: { id: row.lobbyArrivalId, droppedAt: null, state: 'ADMITTED' },
          data: { droppedAt: now },
        });
      }
      return true;
    });
    // Feature 013 — close the participant's open present interval on a clean leave
    // (the segment-sum ledger). No-op when no open segment exists (idempotent leave).
    if (transitioned) {
      await this.presenceSegments.closeSegment({
        mediaSessionId: session.id,
        resolvedIdentityKey: principal.resolvedIdentityKey,
        endedAt: now,
        closeReason: 'LEAVE',
      });
    }
    this.realtime.participantLeft(meetingId, row.id);
    this.telemetry.recordReconnect({
      meetingId,
      mediaSessionId: session.id,
      participantId: row.id,
      kind: 'leave',
    });
  }

  // --- internals ------------------------------------------------------------

  /** Resolve a `guest_session` or `meeting_host` token to a principal (R6). */
  private async resolvePrincipal(token: string): Promise<ResolvedPrincipal> {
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
        guestIdentityId: identity.id,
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
        guestIdentityId: null,
        claimedDisplayName: account?.displayName ?? 'Host',
        isHostToken: true,
        auditActor: { actorType: 'ACCOUNT', actorAccountId: meeting.hostAccountId },
      };
    }

    throw invalidToken();
  }

  private async loadMeeting(
    principal: ResolvedPrincipal,
    correlationId: string,
  ): Promise<{ meeting: Meeting; occurrence: MeetingOccurrence | null }> {
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: principal.meetingId, organizationId: principal.organizationId },
    });
    if (meeting === null) throw invalidToken();
    const occurrence =
      principal.occurrenceId !== null
        ? await this.prisma.meetingOccurrence.findFirst({
            where: {
              id: principal.occurrenceId,
              organizationId: principal.organizationId,
            },
          })
        : null;
    this.assertWithinWindow(meeting, occurrence, principal, correlationId);
    return { meeting, occurrence };
  }

  /**
   * The 012 join consent gate (default-deny). A BLOCKED verdict raises 403
   * CONSENT_REQUIRED and records consent.join_denied; no credential is minted. The
   * no-required-consent path resolves to ALLOWED (the safe default + the real adapter
   * agree). The gate reads via the org-claim-scoped raw client inside the adapter.
   */
  private async requireConsent(
    principal: ResolvedPrincipal,
    correlationId: string,
  ): Promise<void> {
    const verdict = await this.joinConsentGate.evaluateForJoin({
      meetingId: principal.meetingId,
      occurrenceId: principal.occurrenceId,
      resolvedIdentityKey: principal.resolvedIdentityKey,
      isHostToken: principal.isHostToken,
    });
    if (verdict.outcome === 'BLOCKED') {
      await this.audit.record(
        ConsentEvents.joinDenied({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          meetingId: principal.meetingId,
          subjectKey: principal.resolvedIdentityKey,
          requiredPolicyVersionIds: verdict.requiredPolicyVersionIds,
          reason: 'consent_required',
          correlationId,
        }),
      );
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'CONSENT_REQUIRED',
        'Required consent has not been accepted for this meeting',
      );
    }
  }

  /**
   * Feature 029 — the NO-ADMIT-WITHOUT-VERIFIED-IDENTITY gate (default-deny, FR-001/FR-007). A
   * BLOCKED verdict raises 403 IDENTITY_REQUIRED and records identity_verification.join_denied;
   * no credential is minted. The no-IDENTITY_CHECK path resolves to ALLOWED (the safe default +
   * the real adapter agree — a meeting without an IDENTITY_CHECK step is unaffected). The gate
   * reads via the org-claim-scoped raw client inside the adapter, using the SAME hasVerified
   * check the host required-step verdict reads (the two seams AGREE).
   */
  private async requireVerifiedIdentity(
    principal: ResolvedPrincipal,
    correlationId: string,
  ): Promise<void> {
    const verdict = await this.joinIdentityGate.evaluateForJoin({
      meetingId: principal.meetingId,
      occurrenceId: principal.occurrenceId,
      resolvedIdentityKey: principal.resolvedIdentityKey,
      isHostToken: principal.isHostToken,
    });
    if (verdict.outcome === 'BLOCKED') {
      await this.audit.record(
        IdentityVerificationEvents.joinDenied({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          meetingId: principal.meetingId,
          subjectKey: principal.resolvedIdentityKey,
          reason: 'identity_required',
          correlationId,
        }),
      );
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'IDENTITY_REQUIRED',
        'Your identity has not been verified for this meeting',
      );
    }
  }

  /**
   * Feature 031 — the CRISIS-READINESS gate (default-deny, FR-003). A BLOCKED verdict raises 403
   * CRISIS_SAFETY_REQUIRED and records crisis.readiness_blocked; no credential is minted. The
   * no-crisis-step path resolves to ALLOWED (the safe default + the real adapter agree — a meeting
   * without LOCATION/EMERGENCY_CONTACT steps is unaffected). The HOST token is NEVER gated (the
   * adapter short-circuits on isHostToken so the clinician can join to triage). The gate reads the
   * SAME MeetingRequiredStep state the host checklist reads via the org-claim-scoped raw client.
   */
  private async requireCrisisReadiness(
    principal: ResolvedPrincipal,
    correlationId: string,
  ): Promise<void> {
    const verdict = await this.crisisReadinessGate.evaluateForJoin({
      meetingId: principal.meetingId,
      occurrenceId: principal.occurrenceId,
      resolvedIdentityKey: principal.resolvedIdentityKey,
      isHostToken: principal.isHostToken,
    });
    if (verdict.outcome === 'BLOCKED') {
      await this.audit.record(
        CrisisEvents.readinessBlocked({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          meetingId: principal.meetingId,
          subjectKey: principal.resolvedIdentityKey,
          unsatisfiedStepTypes: verdict.unsatisfiedStepTypes,
          reason: 'crisis_safety_required',
          correlationId,
        }),
      );
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'CRISIS_SAFETY_REQUIRED',
        'Your safety information (location + emergency contact) has not been captured for this meeting',
      );
    }
  }

  /** The caller's latest LobbyArrival MUST be ADMITTED (default-deny, recorded). */
  private async requireAdmitted(
    principal: ResolvedPrincipal,
    correlationId: string,
  ): Promise<LobbyArrival> {
    const arrival = await this.findLatestArrival(principal);
    if (arrival === null || arrival.state !== 'ADMITTED') {
      await this.recordRefused(principal, 'not_admitted', correlationId);
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'NOT_ADMITTED',
        'You have not been admitted to this meeting',
      );
    }
    return arrival;
  }

  private async findLatestArrival(
    principal: ResolvedPrincipal,
  ): Promise<LobbyArrival | null> {
    return this.prisma.lobbyArrival.findFirst({
      where: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        resolvedIdentityKey: principal.resolvedIdentityKey,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Feature 028 — the SINGLE effective-role resolution for a credential (US4). The base
   * role comes from the admitted arrival + host token (the 004 mapping); then the
   * meetings-owned MeetingHostGrant read-model is consulted via HOST_ROLE_PORT — a live
   * CO_HOST / PRIMARY_TRANSFER grant for this identity UPGRADES the role to HOST (FR-006).
   * The safe-default port returns false, so a never-promoted identity is unaffected. This
   * is the one place a grant becomes a media role; no caller over-grants.
   */
  private async effectiveRole(
    arrival: LobbyArrival | null,
    principal: ResolvedPrincipal,
  ): Promise<MediaParticipantRole> {
    const base = resolveParticipantRole(
      this.arrivalRoleOf(arrival, principal),
      principal.isHostToken,
    );
    if (base === MediaParticipantRole.HOST) return base;
    const promoted = await this.hostRole.resolvesToHost({
      organizationId: principal.organizationId,
      meetingId: principal.meetingId,
      occurrenceId: principal.occurrenceId,
      resolvedIdentityKey: principal.resolvedIdentityKey,
    });
    return promoted ? MediaParticipantRole.HOST : base;
  }

  /** The admitted arrival's effective role for the grant mapping. */
  private arrivalRoleOf(
    arrival: LobbyArrival | null,
    principal: ResolvedPrincipal,
  ): string | null {
    if (principal.isHostToken) return 'HOST';
    // A member arrival carries no role column on LobbyArrival; observation
    // capacity is inferred from the decision actor type today. A guest is a
    // plain PARTICIPANT. (Richer observation admission flows through the same
    // mapping without a contract change.)
    if (arrival?.decidedByActorType === 'ASSISTANT') return 'ASSISTANT';
    return null;
  }

  /** Lazily create the MediaSession (idempotent on @@unique([meetingId, occurrenceId])). */
  private async ensureSession(
    principal: ResolvedPrincipal,
    meeting: Meeting,
    occurrence: MeetingOccurrence | null,
  ): Promise<MediaSession> {
    const existing = await this.findSession(principal, meeting, occurrence);
    if (existing !== null) return existing;
    try {
      return await this.prisma.mediaSession.create({
        data: {
          organizationId: principal.organizationId,
          meetingId: meeting.id,
          occurrenceId: occurrence?.id ?? null,
          roomName: this.roomNameFor(principal.organizationId, meeting.id, occurrence?.id ?? null),
          mode: meetingLayoutToMode(meeting.layoutMode),
        },
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        const row = await this.findSession(principal, meeting, occurrence);
        if (row !== null) return row;
      }
      throw err;
    }
  }

  private async findSession(
    principal: ResolvedPrincipal,
    meeting: Meeting,
    occurrence: MeetingOccurrence | null,
  ): Promise<MediaSession | null> {
    return this.prisma.mediaSession.findFirst({
      where: {
        organizationId: principal.organizationId,
        meetingId: meeting.id,
        occurrenceId: occurrence?.id ?? null,
      },
    });
  }

  /** Find the active session for the principal's meeting (occurrence-scoped if set). */
  private async findSessionByMeeting(
    principal: ResolvedPrincipal,
  ): Promise<MediaSession | null> {
    return this.prisma.mediaSession.findFirst({
      where: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        occurrenceId: principal.occurrenceId,
      },
      orderBy: { startedAt: 'desc' },
    });
  }

  private async findRow(
    mediaSessionId: string,
    resolvedIdentityKey: string,
  ): Promise<ParticipantMediaState | null> {
    return this.prisma.participantMediaState.findUnique({
      where: {
        mediaSessionId_resolvedIdentityKey: { mediaSessionId, resolvedIdentityKey },
      },
    });
  }

  private async loadRoster(
    mediaSessionId: string,
  ): Promise<ParticipantMediaState[]> {
    return this.prisma.participantMediaState.findMany({
      where: {
        mediaSessionId,
        connectionState: { in: ['CONNECTING', 'CONNECTED', 'RECONNECTING'] },
      },
      orderBy: { joinedAt: 'asc' },
    });
  }

  /** Upsert the participant row to CONNECTING (idempotent; a re-mint updates). */
  private async upsertConnecting(
    tx: Prisma.TransactionClient,
    principal: ResolvedPrincipal,
    mediaSessionId: string,
    arrival: LobbyArrival,
    role: MediaParticipantRole,
    deviceLabel: string | undefined,
  ): Promise<ParticipantMediaState> {
    void deviceLabel; // accepted for the contract; not persisted (minimization)
    void grantFor; // grant is applied at the SFU token; kept as the single mapping
    return tx.participantMediaState.upsert({
      where: {
        mediaSessionId_resolvedIdentityKey: {
          mediaSessionId,
          resolvedIdentityKey: principal.resolvedIdentityKey,
        },
      },
      create: {
        organizationId: principal.organizationId,
        mediaSessionId,
        resolvedIdentityKey: principal.resolvedIdentityKey,
        accountId: principal.accountId,
        guestIdentityId: principal.guestIdentityId,
        lobbyArrivalId: arrival.id,
        displayName: principal.claimedDisplayName,
        participantRole: role,
        connectionState: 'CONNECTING',
      },
      update: {
        connectionState: 'CONNECTING',
        participantRole: role,
        lobbyArrivalId: arrival.id,
        droppedAt: null,
        leftAt: null,
        lastSeenAt: new Date(),
      },
    });
  }

  private async assertCapacity(
    tx: Prisma.TransactionClient,
    principal: ResolvedPrincipal,
    mediaSessionId: string,
    correlationId: string,
  ): Promise<void> {
    const cap = await this.capacity.capacityFor(principal.meetingId);
    if (cap === null) return;
    // Count currently-connected participants OTHER than the caller (a re-mint by
    // an already-present participant must not be refused).
    const connected = await tx.participantMediaState.count({
      where: {
        mediaSessionId,
        connectionState: { in: ['CONNECTED', 'RECONNECTING', 'CONNECTING'] },
        resolvedIdentityKey: { not: principal.resolvedIdentityKey },
      },
    });
    if (connected >= cap) {
      await this.recordRefused(principal, 'capacity', correlationId);
      throw new AppException(
        HttpStatus.CONFLICT,
        'MEDIA_CAPACITY_REACHED',
        'This session is full',
      );
    }
  }

  private async recordRefused(
    principal: ResolvedPrincipal,
    reason: 'not_admitted' | 'capacity' | 'meeting_ended',
    correlationId: string,
  ): Promise<void> {
    await this.audit.record(
      MediaEvents.accessRefused({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        meetingId: principal.meetingId,
        reason,
        correlationId,
      }),
    );
  }

  private stateDelta(row: ParticipantMediaState) {
    return {
      participantId: row.id,
      micMuted: row.micMuted,
      cameraOn: row.cameraOn,
      qualityLevel:
        row.qualityLevel === 'GOOD' ||
        row.qualityLevel === 'FAIR' ||
        row.qualityLevel === 'POOR'
          ? (row.qualityLevel as MediaQualityLevelWire)
          : ('UNKNOWN' as MediaQualityLevelWire),
      connectionState: row.connectionState as RosterEntryDto['connectionState'],
      audioFirst: row.audioFirst,
    };
  }

  private roomNameFor(
    organizationId: string,
    meetingId: string,
    occurrenceId: string | null,
  ): string {
    const base = `org_${organizationId}__mtg_${meetingId}`;
    return occurrenceId !== null ? `${base}__occ_${occurrenceId}` : base;
  }

  private assertWithinWindow(
    meeting: Meeting,
    occurrence: MeetingOccurrence | null,
    principal: ResolvedPrincipal,
    correlationId: string,
  ): void {
    if (meeting.status === 'CANCELLED' || occurrence?.status === 'CANCELLED') {
      void this.recordRefused(principal, 'meeting_ended', correlationId);
      throw new AppException(
        HttpStatus.CONFLICT,
        'MEETING_CANCELLED',
        'This meeting was cancelled',
      );
    }
    if (meeting.status === 'ENDED' || occurrence?.status === 'ENDED') {
      void this.recordRefused(principal, 'meeting_ended', correlationId);
      throw new AppException(
        HttpStatus.CONFLICT,
        'MEETING_ENDED',
        'This meeting has ended',
      );
    }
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

function invalidMediaState(message: string): AppException {
  return new AppException(HttpStatus.CONFLICT, 'INVALID_MEDIA_STATE', message);
}

/** Feature 027 — a self-unmute while host-force-muted (FR-002). */
function forceMuted(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'FORCE_MUTED',
    'You have been muted by the host and cannot unmute yourself',
  );
}

function occurrenceRefOrNull(meetingRef: string, meetingId: string): string | null {
  return meetingRef !== meetingId ? meetingRef : null;
}
