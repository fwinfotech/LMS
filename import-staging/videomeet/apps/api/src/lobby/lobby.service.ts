import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type {
  AutoAdmitRule,
  LobbyArrival,
  LobbyRoom,
  Meeting,
  MeetingOccurrence,
  OrgRole,
  PrismaClient,
} from '@repo/database';
import { Prisma } from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { LobbyEvents, type LobbyActor } from '../audit/lobby-events.js';
import { MeetingAccessEvents } from '../audit/meeting-access-events.js';
import { TokenService } from '../auth/token.service.js';
import { AppException } from '../common/app.exception.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import {
  JOIN_PROOF_PORT,
  type JoinProofPort,
} from '../meetings/access/join-proof.port.js';
import {
  AdmissionPolicyService,
  type ArrivalFacts,
  type RuleFacts,
} from './admission-policy.service.js';
import type { ArrivalSelfDto } from './dto/arrivals.dto.js';
import {
  INVITE_DIRECTORY_PORT,
  type InviteDirectoryPort,
} from './invite-directory.port.js';
import {
  LOBBY_NOTIFICATION_PORT,
  type LobbyNotificationPort,
} from './lobby-notification.port.js';
import {
  LOBBY_REALTIME_PORT,
  type LobbyRealtimePort,
} from './lobby-realtime.port.js';
import { toArrivalSelf, toArrivalView, toMediaHandoff } from './lobby.mappers.js';
import {
  ROOM_CAPACITY_PORT,
  type RoomCapacityPort,
} from './room-capacity.port.js';

/** A verified session principal resolved from a guest_session/meeting_host token. */
interface ResolvedPrincipal {
  organizationId: string;
  meetingId: string;
  occurrenceId: string | null;
  resolvedIdentityKey: string;
  accountId: string | null;
  guestIdentityId: string | null;
  claimedDisplayName: string;
  role: OrgRole | null;
  auditActor: LobbyActor;
  /** Optional reason-for-visit carried from the begin-waiting request body. */
  reasonForVisit: string | null;
}

/**
 * T030 — arrival-lifecycle service (FR-001..FR-010, FR-022/FR-023). Owns the
 * PUBLIC arrival path: it verifies the feature-002 `guest_session`/`meeting_host`
 * session token IN-HANDLER (R6) and scopes by the token's `org` claim via the
 * raw PrismaClient (never the request-scoped TenantPrismaService — guests have
 * no @OrgScoped member request). The admission engine (R3) decides each typed
 * outcome server-side.
 */
@Injectable()
export class LobbyService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly tokens: TokenService,
    private readonly engine: AdmissionPolicyService,
    private readonly audit: AuditRecorder,
    @Inject(INVITE_DIRECTORY_PORT)
    private readonly inviteDirectory: InviteDirectoryPort,
    @Inject(LOBBY_NOTIFICATION_PORT)
    private readonly notifications: LobbyNotificationPort,
    @Inject(ROOM_CAPACITY_PORT) private readonly capacity: RoomCapacityPort,
    @Inject(LOBBY_REALTIME_PORT) private readonly realtime: LobbyRealtimePort,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(JOIN_PROOF_PORT) private readonly joinProof: JoinProofPort,
  ) {}

  /** Begin (or resume) waiting for the meeting carried by the session token. */
  async beginWaiting(
    sessionToken: string,
    reasonForVisit: string | undefined,
    correlationId: string,
    reproof?: string | undefined,
  ): Promise<ArrivalSelfDto> {
    const principal = await this.resolvePrincipal(sessionToken);
    principal.reasonForVisit = reasonForVisit ?? null;
    const { meeting } = await this.loadMeeting(principal);
    const room = await this.ensureRoom(principal, meeting);

    // Re-admission fast-path (US5) takes precedence over a fresh evaluation.
    const fastPath = await this.tryReadmission(
      principal,
      meeting,
      room,
      correlationId,
      reproof,
    );
    if (fastPath !== null) return fastPath;

    const inviteStatus = await this.resolveInviteStatus(principal, meeting);
    const rules = await this.loadRules(principal.organizationId, meeting.id, room.id);
    const arrivalFacts: ArrivalFacts = { role: principal.role, inviteStatus };
    const decision = this.engine.evaluate(
      arrivalFacts,
      { admissionPolicy: room.admissionPolicy, locked: room.locked },
      rules.map(toRuleFacts),
    );

    if (decision === 'REFUSE_LOCKED') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'ROOM_LOCKED',
        'The room is locked — new arrivals are not admitted',
      );
    }

    // De-dup: an existing LIVE row for this identity is returned as-is.
    const existing = await this.findLiveArrival(meeting.id, principal.resolvedIdentityKey);
    if (existing !== null) {
      return this.selfFor(existing);
    }

    if (decision === 'PROCEED_OPEN') {
      return this.createDirectlyAdmitted(
        principal,
        meeting,
        room,
        inviteStatus,
        { decisionKind: 'MANUAL_HOST', actorType: null, matchedRuleId: null, readmission: false, reason: 'open_policy' },
        correlationId,
      );
    }

    if (decision === 'AUTO_ADMIT') {
      const matchedRule = rules.find(
        (r) => ruleAdmits(r, arrivalFacts),
      );
      await this.assertCapacity(meeting.id, room.id);
      return this.createDirectlyAdmitted(
        principal,
        meeting,
        room,
        inviteStatus,
        {
          decisionKind: 'AUTO_RULE',
          actorType: 'SYSTEM',
          matchedRuleId: matchedRule?.id ?? null,
          readmission: false,
          reason: null,
        },
        correlationId,
      );
    }

    // HOLD (default-deny) — create the WAITING row.
    return this.createWaiting(principal, meeting, room, inviteStatus, correlationId);
  }

  /** Poll own status; refreshes lastSeenAt so the idle sweep does not mark LEFT. */
  async getOwnStatus(sessionToken: string): Promise<ArrivalSelfDto> {
    const principal = await this.resolvePrincipal(sessionToken);
    const arrival = await this.prisma.lobbyArrival.findFirst({
      where: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        resolvedIdentityKey: principal.resolvedIdentityKey,
      },
      orderBy: { createdAt: 'desc' },
    });
    if (arrival === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }
    if (arrival.state === 'WAITING') {
      await this.prisma.lobbyArrival.updateMany({
        where: { id: arrival.id, state: 'WAITING' },
        data: { lastSeenAt: new Date() },
      });
    }
    return this.selfFor(arrival);
  }

  /** Voluntary abandon (idempotent — leaving a terminal arrival is a no-op). */
  async leave(sessionToken: string, correlationId: string): Promise<void> {
    const principal = await this.resolvePrincipal(sessionToken);
    const arrival = await this.prisma.lobbyArrival.findFirst({
      where: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        resolvedIdentityKey: principal.resolvedIdentityKey,
        state: 'WAITING',
      },
      orderBy: { createdAt: 'desc' },
    });
    if (arrival === null) return; // idempotent no-op

    const result = await this.prisma.lobbyArrival.updateMany({
      where: { id: arrival.id, state: 'WAITING' },
      data: { state: 'LEFT', leftAt: new Date() },
    });
    if (result.count !== 1) return;
    await this.audit.record(
      LobbyEvents.left({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        arrivalId: arrival.id,
        reason: 'abandoned',
        correlationId,
      }),
    );
    this.realtime.arrivalLeft(arrival.meetingId, arrival.id);
  }

  // --- internals ------------------------------------------------------------

  /**
   * Resolve a `guest_session` or `meeting_host` token to a principal. Members
   * who joined by a host link carry role HOST; guests carry role null and are
   * keyed by their GuestIdentity (FR-004 de-dup key).
   */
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
        role: null,
        auditActor: { actorType: 'GUEST', actorGuestId: identity.id },
        reasonForVisit: null,
      };
    }

    // The 002 meeting_host session token shares the `meeting_host` purpose, so
    // verifyMeetingJoinToken(…, 'HOST') accepts it (T016 seam — no new purpose).
    const host = await this.tokens.verifyMeetingJoinToken(token, 'HOST');
    if (host !== null) {
      const meeting = await this.prisma.meeting.findUnique({
        where: { id: host.mid },
      });
      if (meeting === null || meeting.organizationId !== host.org) {
        throw invalidToken();
      }
      // The link-joined host is attributed by the meeting's host account.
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
        role: 'HOST',
        auditActor: { actorType: 'ACCOUNT', actorAccountId: meeting.hostAccountId },
        reasonForVisit: null,
      };
    }

    throw invalidToken();
  }

  private async loadMeeting(
    principal: ResolvedPrincipal,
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
    // Window/terminal-state guard (owned by 002): refuse outside the join window.
    this.assertWithinWindow(meeting, occurrence);
    return { meeting, occurrence };
  }

  /** Lazily create the LobbyRoom from the meeting's admission policy. */
  private async ensureRoom(
    principal: ResolvedPrincipal,
    meeting: Meeting,
  ): Promise<LobbyRoom> {
    const existing = await this.prisma.lobbyRoom.findUnique({
      where: { meetingId: meeting.id },
    });
    if (existing !== null) return existing;
    try {
      return await this.prisma.lobbyRoom.create({
        data: {
          organizationId: principal.organizationId,
          meetingId: meeting.id,
          admissionPolicy: meeting.admissionPolicy,
        },
      });
    } catch (err) {
      // Concurrent first-arrival race: another request created it first.
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        const row = await this.prisma.lobbyRoom.findUnique({
          where: { meetingId: meeting.id },
        });
        if (row !== null) return row;
      }
      throw err;
    }
  }

  private async resolveInviteStatus(
    principal: ResolvedPrincipal,
    meeting: Meeting,
  ): Promise<'INVITED' | 'UNKNOWN'> {
    // Members authenticated by an access-class principal in the meeting's org
    // are INVITED by role; the link-joined host is INVITED. Guests consult the
    // InviteDirectoryPort (default false → UNKNOWN). INDETERMINATE → UNKNOWN.
    if (principal.accountId !== null) {
      const membership = await this.prisma.membership.findFirst({
        where: {
          organizationId: principal.organizationId,
          accountId: principal.accountId,
          status: 'ACTIVE',
        },
      });
      if (membership !== null) return 'INVITED';
    }
    const recognized = await this.inviteDirectory.isRecognizedInvitee({
      organizationId: principal.organizationId,
      meetingId: meeting.id,
      resolvedIdentityKey: principal.resolvedIdentityKey,
    });
    return recognized ? 'INVITED' : 'UNKNOWN';
  }

  private async loadRules(
    organizationId: string,
    meetingId: string,
    lobbyRoomId: string,
  ): Promise<AutoAdmitRule[]> {
    return this.prisma.autoAdmitRule.findMany({
      where: {
        organizationId,
        enabled: true,
        OR: [{ meetingId: null }, { meetingId }, { lobbyRoomId }],
      },
    });
  }

  private async findLiveArrival(
    meetingId: string,
    resolvedIdentityKey: string,
  ): Promise<LobbyArrival | null> {
    return this.prisma.lobbyArrival.findFirst({
      where: {
        meetingId,
        resolvedIdentityKey,
        state: { in: ['WAITING', 'ADMITTED'] },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  private async createWaiting(
    principal: ResolvedPrincipal,
    meeting: Meeting,
    room: LobbyRoom,
    inviteStatus: 'INVITED' | 'UNKNOWN',
    correlationId: string,
  ): Promise<ArrivalSelfDto> {
    let arrival: LobbyArrival;
    try {
      arrival = await this.prisma.$transaction(async (tx) => {
        const created = await tx.lobbyArrival.create({
          data: this.arrivalData(principal, meeting, room, inviteStatus, {
            state: 'WAITING',
          }),
        });
        await this.audit.record(
          LobbyEvents.arrivalWaiting({
            organizationId: principal.organizationId,
            actor: principal.auditActor,
            arrivalId: created.id,
            inviteStatus,
            correlationId,
          }),
          tx,
        );
        return created;
      });
    } catch (err) {
      // The partial unique index caught a concurrent duplicate — return the live row.
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        const live = await this.findLiveArrival(
          meeting.id,
          principal.resolvedIdentityKey,
        );
        if (live !== null) return this.selfFor(live);
      }
      throw err;
    }

    await this.notifications.someoneWaiting({
      organizationId: principal.organizationId,
      meetingId: meeting.id,
      arrivalId: arrival.id,
      claimedDisplayName: principal.claimedDisplayName,
      arrivedAt: arrival.arrivedAt,
      correlationId,
    });
    this.realtime.arrivalWaiting(meeting.id, {
      hostView: this.realtimeView(arrival, 'HOST'),
      assistantView: this.realtimeView(arrival, 'ASSISTANT'),
    });
    return this.selfFor(arrival, 1);
  }

  private async createDirectlyAdmitted(
    principal: ResolvedPrincipal,
    meeting: Meeting,
    room: LobbyRoom,
    inviteStatus: 'INVITED' | 'UNKNOWN',
    decision: {
      decisionKind: 'AUTO_RULE' | 'MANUAL_HOST';
      actorType: 'SYSTEM' | null;
      matchedRuleId: string | null;
      readmission: boolean;
      reason: string | null;
    },
    correlationId: string,
  ): Promise<ArrivalSelfDto> {
    const now = new Date();
    const arrival = await this.prisma.$transaction(async (tx) => {
      const created = await tx.lobbyArrival.create({
        data: this.arrivalData(principal, meeting, room, inviteStatus, {
          state: 'ADMITTED',
          decisionKind: decision.decisionKind,
          decidedByActorType: decision.actorType,
          matchedRuleId: decision.matchedRuleId,
          decisionReason: decision.reason,
          admittedAt: now,
        }),
      });
      if (decision.decisionKind === 'AUTO_RULE') {
        await this.audit.record(
          LobbyEvents.autoAdmitted({
            organizationId: principal.organizationId,
            arrivalId: created.id,
            matchedRuleId: decision.matchedRuleId ?? 'unknown',
            correlationId,
          }),
          tx,
        );
      } else {
        // OPEN-policy direct entry — still recorded for the timeline (FR-003/SC-001).
        await this.audit.record(
          LobbyEvents.admitted({
            organizationId: principal.organizationId,
            actorAccountId: principal.accountId ?? meeting.hostAccountId,
            arrivalId: created.id,
            decisionKind: 'OPEN_POLICY',
            correlationId,
          }),
          tx,
        );
      }
      return created;
    });
    this.realtime.arrivalDecided(meeting.id, {
      arrivalId: arrival.id,
      state: 'ADMITTED',
      decision: this.realtimeView(arrival, 'HOST').decision,
    });
    return this.selfFor(arrival);
  }

  /** Re-admission fast-path (US5/FR-022/FR-023, C3) — implemented in T074. */
  private async tryReadmission(
    principal: ResolvedPrincipal,
    meeting: Meeting,
    room: LobbyRoom,
    correlationId: string,
    reproof?: string | undefined,
  ): Promise<ArrivalSelfDto | null> {
    // The most recent terminal row for this identity that was ADMITTED then
    // dropped (no later DENIED) qualifies for the fast-path.
    const last = await this.prisma.lobbyArrival.findFirst({
      where: {
        meetingId: meeting.id,
        resolvedIdentityKey: principal.resolvedIdentityKey,
      },
      orderBy: { createdAt: 'desc' },
    });
    if (last === null) return null;
    // Feature 027 — an EJECTED arrival is NON-LIVE and must NEVER auto-readmit
    // (FR-003): a host removal is deliberate. The participant may re-arrive (a
    // fresh WAITING row a host could admit), but the fast-path is closed; a locked
    // room then refuses the fresh arrival via the decision engine (ROOM_LOCKED).
    if (last.state === 'EJECTED') return null;
    // A WAITING row is handled by de-dup; only a dropped ADMITTED row (the
    // connection-lost state owned by 004 — set via droppedAt) fast-paths.
    const droppedAdmitted =
      last.state === 'ADMITTED' &&
      last.admittedAt !== null &&
      last.droppedAt !== null &&
      last.deniedAt === null;
    if (!droppedAdmitted) return null;

    // Locked → refuse (US5-AS2); window closed handled by loadMeeting already. The
    // lock check is FIRST: a locked room refuses a reconnect REGARDLESS of a valid
    // re-proof (FR-004/SC-002 — no proof bypasses the lock or the queue).
    if (room.locked) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'ROOM_LOCKED',
        'The room is locked — new arrivals are not admitted',
      );
    }

    // Feature 028 — the guest reconnect RE-PROOF gate (US3/FR-004), AFTER the unchanged
    // lock check. When the originating link required re-proof, a reconnecting identity
    // MUST present a valid proof before the fast-path re-admits; re-proof is exactly-once
    // (idempotent via the append-only ProcessedReproof @@unique). A null-guarded no-op when
    // no reproof-required link governs this identity (backward-compatible — legacy reconnects
    // still fast-path).
    await this.enforceReproof(principal, correlationId, reproof);

    const now = new Date();
    // Re-activate the SAME row in place (the partial unique index allows only
    // one live ADMITTED row per identity, so we cannot create a second).
    const arrival = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.lobbyArrival.update({
        where: { id: last.id },
        data: {
          state: 'ADMITTED',
          decisionKind: 'READMISSION',
          decidedByActorType: 'SYSTEM',
          readmission: true,
          droppedAt: null,
          admittedAt: now,
        },
      });
      await this.audit.record(
        LobbyEvents.readmitted({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          arrivalId: updated.id,
          correlationId,
        }),
        tx,
      );
      return updated;
    });
    const self = await this.selfFor(arrival);
    this.realtime.arrivalDecided(meeting.id, {
      arrivalId: arrival.id,
      state: 'ADMITTED',
      decision: this.realtimeView(arrival, 'HOST').decision,
    });
    this.realtime.arrivalSelfState(arrival.id, self);
    return self;
  }

  /**
   * Feature 028 — the reconnect RE-PROOF gate (US3/FR-004). Finds the originating
   * reproof-required link that THIS identity redeemed (a JoinLink for this meeting with
   * `reproofRequired = true` whose binding was consumed by this identity, OR — for an
   * unbound passcode-gated reproof link — any reproof-required link for the meeting). If
   * none governs the identity (or the global kill-switch is off), it is a no-op (legacy
   * reconnects unaffected). Otherwise the supplied proof MUST verify (JoinProofPort); a
   * missing/invalid proof → 403 REPROOF_REQUIRED (recorded). Success is exactly-once: the
   * append-only ProcessedReproof @@unique([joinLinkId, resolvedIdentityKey]) makes a repeat
   * reconnect idempotent (a second valid proof finds the existing row and does not duplicate).
   */
  private async enforceReproof(
    principal: ResolvedPrincipal,
    correlationId: string,
    reproof: string | undefined,
  ): Promise<void> {
    if (!this.env.meetingReproofEnabled) return;

    const link = await this.findReproofLink(principal);
    if (link === null) return; // no reproof-required link governs this identity

    // Idempotent: a prior successful re-proof by this identity on this link is honored
    // without re-presenting a proof (exactly-once, FR-004).
    const prior = await this.prisma.processedReproof.findUnique({
      where: {
        joinLinkId_resolvedIdentityKey: {
          joinLinkId: link.id,
          resolvedIdentityKey: principal.resolvedIdentityKey,
        },
      },
    });
    if (prior !== null) {
      await this.audit.record(
        MeetingAccessEvents.reproofSucceeded({
          organizationId: principal.organizationId,
          actor: this.accessActor(principal),
          joinLinkId: link.id,
          arrivalId: 'reconnect',
          idempotent: true,
          correlationId,
        }),
      );
      return;
    }

    if (reproof === undefined || reproof.length === 0) {
      await this.recordReproofRefused(principal, link.id, 'missing_proof', correlationId);
      throw reproofRequired();
    }

    const result = await this.joinProof.verify({
      proof: reproof,
      expectedPasscodeHash: link.passcodeHash,
      resolvedIdentityKey: principal.resolvedIdentityKey,
    });
    if (!result.ok) {
      await this.recordReproofRefused(principal, link.id, 'invalid_proof', correlationId);
      throw reproofRequired();
    }

    // Record the exactly-once re-proof (append-only). A concurrent duplicate → P2002,
    // caught as the idempotent no-op (the SAME identity re-proving twice).
    try {
      await this.prisma.processedReproof.create({
        data: {
          organizationId: principal.organizationId,
          joinLinkId: link.id,
          resolvedIdentityKey: principal.resolvedIdentityKey,
          proofHash: result.proofHash,
          correlationId,
        },
      });
    } catch (err) {
      if (
        !(err instanceof Prisma.PrismaClientKnownRequestError) ||
        err.code !== 'P2002'
      ) {
        throw err;
      }
    }
    await this.audit.record(
      MeetingAccessEvents.reproofSucceeded({
        organizationId: principal.organizationId,
        actor: this.accessActor(principal),
        joinLinkId: link.id,
        arrivalId: 'reconnect',
        idempotent: false,
        correlationId,
      }),
    );
  }

  /** The reproof-required link governing this identity for this meeting (or null). */
  private async findReproofLink(
    principal: ResolvedPrincipal,
  ): Promise<{ id: string; passcodeHash: string | null } | null> {
    // Prefer a bound link this identity already consumed (the binding ties identity→link).
    const bound = await this.prisma.joinLink.findFirst({
      where: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        reproofRequired: true,
        bindingConsumedByIdentityKey: principal.resolvedIdentityKey,
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, passcodeHash: true },
    });
    if (bound !== null) return bound;
    // Otherwise an unbound reproof-required link for the meeting (passcode-only reproof).
    return this.prisma.joinLink.findFirst({
      where: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        reproofRequired: true,
        boundInviteeId: null,
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, passcodeHash: true },
    });
  }

  private async recordReproofRefused(
    principal: ResolvedPrincipal,
    joinLinkId: string,
    reason: string,
    correlationId: string,
  ): Promise<void> {
    await this.audit.record(
      MeetingAccessEvents.reproofRefused({
        organizationId: principal.organizationId,
        actor: this.accessActor(principal),
        joinLinkId,
        reason,
        correlationId,
      }),
    );
  }

  /** Map the lobby principal to a meeting-access actor (account | guest | system). */
  private accessActor(principal: ResolvedPrincipal) {
    if (principal.accountId !== null) {
      return { actorType: 'ACCOUNT' as const, actorAccountId: principal.accountId };
    }
    if (principal.guestIdentityId !== null) {
      return { actorType: 'GUEST' as const, actorGuestId: principal.guestIdentityId };
    }
    return { actorType: 'SYSTEM' as const };
  }

  private async assertCapacity(meetingId: string, lobbyRoomId: string): Promise<void> {
    const cap = await this.capacity.capacityFor(meetingId);
    if (cap === null) return;
    const admitted = await this.prisma.lobbyArrival.count({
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

  private arrivalData(
    principal: ResolvedPrincipal,
    meeting: Meeting,
    room: LobbyRoom,
    inviteStatus: 'INVITED' | 'UNKNOWN',
    overrides: Partial<Prisma.LobbyArrivalUncheckedCreateInput>,
  ): Prisma.LobbyArrivalUncheckedCreateInput {
    return {
      organizationId: principal.organizationId,
      lobbyRoomId: room.id,
      meetingId: meeting.id,
      occurrenceId: principal.occurrenceId,
      resolvedIdentityKey: principal.resolvedIdentityKey,
      accountId: principal.accountId,
      guestIdentityId: principal.guestIdentityId,
      claimedDisplayName: principal.claimedDisplayName,
      reasonForVisit: principal.reasonForVisit,
      inviteStatus,
      ...overrides,
    };
  }

  /** Role-projected view for a realtime delta (no intake fetch on the public path). */
  private realtimeView(arrival: LobbyArrival, role: OrgRole) {
    return toArrivalView({ ...arrival, flags: [] }, role, null);
  }

  private async selfFor(
    arrival: LobbyArrival,
    forcedPosition?: number,
  ): Promise<ArrivalSelfDto> {
    let position: number | null = null;
    if (arrival.state === 'WAITING') {
      position =
        forcedPosition ??
        (await this.positionInQueue(arrival));
    }
    return toArrivalSelf(arrival, toMediaHandoff(arrival), position);
  }

  private async positionInQueue(arrival: LobbyArrival): Promise<number> {
    const ahead = await this.prisma.lobbyArrival.count({
      where: {
        lobbyRoomId: arrival.lobbyRoomId,
        state: 'WAITING',
        arrivedAt: { lt: arrival.arrivedAt },
      },
    });
    return ahead + 1;
  }

  private assertWithinWindow(
    meeting: Meeting,
    occurrence: MeetingOccurrence | null,
  ): void {
    if (meeting.status === 'CANCELLED' || occurrence?.status === 'CANCELLED') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'MEETING_CANCELLED',
        'This meeting was cancelled',
      );
    }
    if (meeting.status === 'ENDED' || occurrence?.status === 'ENDED') {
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
    // The guest's meetingRef is either a meetingId or an occurrenceId (002).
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

function reproofRequired(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'REPROOF_REQUIRED',
    'Re-present your meeting passcode to reconnect',
  );
}

function occurrenceRefOrNull(meetingRef: string, meetingId: string): string | null {
  return meetingRef !== meetingId ? meetingRef : null;
}

function toRuleFacts(rule: AutoAdmitRule): RuleFacts {
  return {
    matchRole: rule.matchRole,
    matchInviteStatus: rule.matchInviteStatus,
    outcome: rule.outcome,
    enabled: rule.enabled,
  };
}

function ruleAdmits(rule: AutoAdmitRule, arrival: ArrivalFacts): boolean {
  if (!rule.enabled || rule.outcome !== 'ADMIT') return false;
  if (rule.matchRole !== null && rule.matchRole !== arrival.role) return false;
  if (
    rule.matchInviteStatus !== null &&
    rule.matchInviteStatus !== arrival.inviteStatus
  ) {
    return false;
  }
  return rule.matchRole !== null || rule.matchInviteStatus !== null;
}
