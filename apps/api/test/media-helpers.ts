import { Injectable } from '@nestjs/common';
import type {
  AbuseReportedPayload,
  BreakoutClosingWarningPayload,
  BreakoutMovedPayload,
  BreakoutReturnedPayload,
  BreakoutStateDelta,
  ChatDeletedPayload,
  ChatMessagePayload,
  ChatStateDelta,
  HandRaisePayload,
  ParticipantStateDelta,
  PollResultsPayload,
  PollStatePayload,
  PrivilegeStateDelta,
  QaQuestionPayload,
  ReactionBurstPayload,
  RecordingStateDelta,
  ShareRequestPayload,
  ShareStartedPayload,
  ShareStateDelta,
} from '../src/media/dto/session-events.dto.js';
import type {
  RoomModeDto,
  RosterEntryDto,
  SessionRoomDto,
} from '../src/media/dto/session-room.dto.js';
import type { SessionRealtimePort } from '../src/media/session-realtime.port.js';
import type {
  MintTokenInput,
  MintedToken,
  StartEgressInput,
  StartEgressResult,
  StopEgressInput,
  StopEgressResult,
} from '../src/media/media-server.port.js';
import { grantForRole } from '../src/media/media-server.port.js';
import { api, type Harness, type TestOrg } from './helpers.js';
import {
  createMeeting,
  hostJoin,
  hostLink,
  participantJoin,
  participantLink,
  type CreatedMeeting,
} from './meetings-helpers.js';
import {
  beginArrival,
  createWaitingRoomMeeting,
  hostSession,
  participantSession,
} from './lobby-helpers.js';

/**
 * Recording in-memory {@link SessionRealtimePort} (R8) — bound in tests so the
 * suite never opens a socket. Every published delta is captured for assertion
 * (the exact 003 LOBBY_REALTIME_PORT approach).
 */
@Injectable()
export class RecordingSessionRealtimeAdapter implements SessionRealtimePort {
  readonly joined: { meetingId: string; entry: RosterEntryDto }[] = [];
  readonly states: { meetingId: string; delta: ParticipantStateDelta }[] = [];
  readonly left: { meetingId: string; participantId: string }[] = [];
  readonly modes: { meetingId: string; mode: RoomModeDto }[] = [];
  readonly rooms: { meetingId: string; room: SessionRoomDto }[] = [];
  readonly reconciled: { meetingId: string; removed: string[] }[] = [];
  readonly shareStates: { meetingId: string; delta: ShareStateDelta }[] = [];
  readonly shareStarts: { meetingId: string; payload: ShareStartedPayload }[] = [];
  readonly shareStops: {
    meetingId: string;
    payload: { shareEventId: string; endReason: string };
  }[] = [];
  readonly shareRequests: { meetingId: string; payload: ShareRequestPayload }[] = [];
  // Feature 006 — chat push captures (per-identity keys recorded so private-scope
  // tests can assert a non-party key never received the frame).
  readonly chatMessages: { meetingId: string; payload: ChatMessagePayload }[] = [];
  readonly chatAnnouncements: { meetingId: string; payload: ChatMessagePayload }[] = [];
  readonly chatPrivates: {
    meetingId: string;
    recipientKeys: readonly string[];
    payload: ChatMessagePayload;
  }[] = [];
  readonly chatStates: { meetingId: string; delta: ChatStateDelta }[] = [];
  readonly chatDeletes: {
    meetingId: string;
    recipientKeys: readonly string[] | null;
    payload: ChatDeletedPayload;
  }[] = [];
  // Feature 007 — breakout push captures (per-identity recipient keys recorded so
  // confidentiality tests can assert a non-member identity key never received a frame).
  readonly breakoutStates: { meetingId: string; delta: BreakoutStateDelta }[] = [];
  readonly breakoutMoves: {
    meetingId: string;
    identityKeys: readonly string[];
    payload: BreakoutMovedPayload;
  }[] = [];
  readonly breakoutClosingWarnings: {
    meetingId: string;
    identityKeys: readonly string[];
    payload: BreakoutClosingWarningPayload;
  }[] = [];
  readonly breakoutReturns: {
    meetingId: string;
    identityKeys: readonly string[] | null;
    payload: BreakoutReturnedPayload;
  }[] = [];
  // Feature 008 — recording-indicator captures (every recordingState broadcast).
  readonly recordingStates: { meetingId: string; delta: RecordingStateDelta }[] = [];
  // Feature 027 — moderation captures (staff-room hand-raise + abuse-report; whole-room lower).
  readonly handRaises: { meetingId: string; payload: HandRaisePayload }[] = [];
  readonly handLowers: { meetingId: string; payload: HandRaisePayload }[] = [];
  readonly abuseReports: { meetingId: string; payload: AbuseReportedPayload }[] = [];
  // Feature 030 — privilege/seal indicator captures (every privilegeState broadcast).
  readonly privilegeStates: { meetingId: string; delta: PrivilegeStateDelta }[] = [];
  // Feature 038 — engagement captures (whole-room poll/Q&A/reaction deltas + poll results).
  readonly pollStates: { meetingId: string; payload: PollStatePayload }[] = [];
  readonly pollResultsCaptured: { meetingId: string; payload: PollResultsPayload }[] = [];
  readonly qaQuestionDeltas: { meetingId: string; payload: QaQuestionPayload }[] = [];
  readonly reactionBursts: { meetingId: string; payload: ReactionBurstPayload }[] = [];

  participantJoined(meetingId: string, entry: RosterEntryDto): void {
    this.joined.push({ meetingId, entry });
  }
  participantState(meetingId: string, delta: ParticipantStateDelta): void {
    this.states.push({ meetingId, delta });
  }
  participantLeft(meetingId: string, participantId: string): void {
    this.left.push({ meetingId, participantId });
  }
  modeChanged(meetingId: string, mode: RoomModeDto): void {
    this.modes.push({ meetingId, mode });
  }
  roomState(meetingId: string, room: SessionRoomDto): void {
    this.rooms.push({ meetingId, room });
  }
  rosterReconciled(meetingId: string, removed: string[]): void {
    this.reconciled.push({ meetingId, removed });
  }
  shareState(meetingId: string, delta: ShareStateDelta): void {
    this.shareStates.push({ meetingId, delta });
  }
  shareStarted(meetingId: string, payload: ShareStartedPayload): void {
    this.shareStarts.push({ meetingId, payload });
  }
  shareStopped(
    meetingId: string,
    payload: { shareEventId: string; endReason: string },
  ): void {
    this.shareStops.push({ meetingId, payload });
  }
  shareRequest(meetingId: string, payload: ShareRequestPayload): void {
    this.shareRequests.push({ meetingId, payload });
  }
  chatMessage(meetingId: string, payload: ChatMessagePayload): void {
    this.chatMessages.push({ meetingId, payload });
  }
  chatAnnouncement(meetingId: string, payload: ChatMessagePayload): void {
    this.chatAnnouncements.push({ meetingId, payload });
  }
  chatPrivate(
    meetingId: string,
    recipientKeys: readonly string[],
    payload: ChatMessagePayload,
  ): void {
    this.chatPrivates.push({ meetingId, recipientKeys, payload });
  }
  chatState(meetingId: string, delta: ChatStateDelta): void {
    this.chatStates.push({ meetingId, delta });
  }
  chatDeleted(
    meetingId: string,
    recipientKeys: readonly string[] | null,
    payload: ChatDeletedPayload,
  ): void {
    this.chatDeletes.push({ meetingId, recipientKeys, payload });
  }
  breakoutState(meetingId: string, delta: BreakoutStateDelta): void {
    this.breakoutStates.push({ meetingId, delta });
  }
  breakoutMoved(
    meetingId: string,
    identityKeys: readonly string[],
    payload: BreakoutMovedPayload,
  ): void {
    this.breakoutMoves.push({ meetingId, identityKeys, payload });
  }
  breakoutClosingWarning(
    meetingId: string,
    identityKeys: readonly string[],
    payload: BreakoutClosingWarningPayload,
  ): void {
    this.breakoutClosingWarnings.push({ meetingId, identityKeys, payload });
  }
  breakoutReturned(
    meetingId: string,
    identityKeys: readonly string[] | null,
    payload: BreakoutReturnedPayload,
  ): void {
    this.breakoutReturns.push({ meetingId, identityKeys, payload });
  }
  recordingState(meetingId: string, delta: RecordingStateDelta): void {
    this.recordingStates.push({ meetingId, delta });
  }
  handRaised(meetingId: string, payload: HandRaisePayload): void {
    this.handRaises.push({ meetingId, payload });
  }
  handLowered(meetingId: string, payload: HandRaisePayload): void {
    this.handLowers.push({ meetingId, payload });
  }
  abuseReported(meetingId: string, payload: AbuseReportedPayload): void {
    this.abuseReports.push({ meetingId, payload });
  }
  privilegeState(meetingId: string, delta: PrivilegeStateDelta): void {
    this.privilegeStates.push({ meetingId, delta });
  }
  pollState(meetingId: string, payload: PollStatePayload): void {
    this.pollStates.push({ meetingId, payload });
  }
  pollResults(meetingId: string, payload: PollResultsPayload): void {
    this.pollResultsCaptured.push({ meetingId, payload });
  }
  qaQuestion(meetingId: string, payload: QaQuestionPayload): void {
    this.qaQuestionDeltas.push({ meetingId, payload });
  }
  reactionBurst(meetingId: string, payload: ReactionBurstPayload): void {
    this.reactionBursts.push({ meetingId, payload });
  }
}

/**
 * Recording mock {@link MediaServerPort} — never runs token crypto / SDK and never
 * opens an SFU connection. Returns a deterministic fake token + egress result and
 * records every mint/egress call so tests can assert the grant + room scope and the
 * record→store→hash flow without an SFU. The egress knobs (set via
 * {@link configureRecordingEgress}) let a test force a finalize FAILURE or return a
 * SPECIFIC byte buffer (so the integrity suite can compute the expected contentHash
 * and later mutate the stored file to force a mismatch).
 */
@Injectable()
export class RecordingMediaServerAdapter {
  readonly mints: MintTokenInput[] = [];

  async mintToken(input: MintTokenInput): Promise<MintedToken> {
    this.mints.push(input);
    return {
      token: `fake-token:${input.roomName}:${input.identity}`,
      serverUrl: null,
      expiresAt: new Date(Date.now() + input.ttlSec * 1000),
    };
  }

  async startEgress(input: StartEgressInput): Promise<StartEgressResult> {
    recordingEgressCalls.starts.push(input);
    if (recordingEgressConfig.failStart) {
      throw new Error('egress start forced failure (test knob)');
    }
    return { egressHandle: `egress_${input.recordingId}` };
  }

  async stopEgress(input: StopEgressInput): Promise<StopEgressResult> {
    recordingEgressCalls.stops.push(input);
    if (recordingEgressConfig.failStop) {
      throw new Error('egress stop forced failure (test knob)');
    }
    const bytes =
      recordingEgressConfig.bytes ??
      new TextEncoder().encode(`videomeet-recording:${input.egressHandle}`);
    return { mediaBytes: bytes, contentType: 'video/webm', durationMs: 1000 };
  }

  grantFor(input: MintTokenInput) {
    return grantForRole(input.participantRole);
  }
}

/** Module-level egress knobs for the recording media adapter (per-suite config). */
export const recordingEgressConfig: {
  failStart: boolean;
  failStop: boolean;
  bytes: Uint8Array | null;
} = { failStart: false, failStop: false, bytes: null };

/** Recorded egress calls (so a test can assert startEgress was NOT called on a denied/blocked start). */
export const recordingEgressCalls: {
  starts: StartEgressInput[];
  stops: StopEgressInput[];
} = { starts: [], stops: [] };

/** Configure + reset the egress knobs/captures for a test. */
export function configureRecordingEgress(
  config: Partial<{ failStart: boolean; failStop: boolean; bytes: Uint8Array | null }> = {},
): void {
  recordingEgressConfig.failStart = config.failStart ?? false;
  recordingEgressConfig.failStop = config.failStop ?? false;
  recordingEgressConfig.bytes = config.bytes ?? null;
  recordingEgressCalls.starts.length = 0;
  recordingEgressCalls.stops.length = 0;
}

/** A capacity adapter returning a fixed cap (SC-013). */
export function fixedMediaCapacityAdapter(cap: number | null) {
  @Injectable()
  class FixedMediaCapacityAdapter {
    async capacityFor(): Promise<number | null> {
      return cap;
    }
  }
  return FixedMediaCapacityAdapter;
}

/**
 * Admit a participant through the REAL 003 flow (OPEN policy auto-admits): create
 * an OPEN-policy meeting, join as participant, begin arrival → ADMITTED. Returns
 * the meeting + the guest_session token.
 */
export async function admittedParticipant(
  h: Harness,
  org: TestOrg,
  ownerToken: string,
  displayName = 'Therapy Client',
): Promise<{ meeting: CreatedMeeting; sessionToken: string }> {
  const meeting = await createWaitingRoomMeeting(h, org, ownerToken, {
    admissionPolicy: 'OPEN',
  });
  const sessionToken = await participantSession(h, meeting, displayName);
  const arrival = await beginArrival(h, sessionToken);
  if (arrival.status !== 201) {
    throw new Error(`begin arrival failed: ${arrival.status} ${JSON.stringify(arrival.body)}`);
  }
  return { meeting, sessionToken };
}

/** A participant who reached only WAITING (WAITING_ROOM policy, never admitted). */
export async function waitingParticipant(
  h: Harness,
  org: TestOrg,
  ownerToken: string,
  displayName = 'Waiting Client',
): Promise<{ meeting: CreatedMeeting; sessionToken: string }> {
  const meeting = await createWaitingRoomMeeting(h, org, ownerToken, {
    admissionPolicy: 'WAITING_ROOM',
  });
  const sessionToken = await participantSession(h, meeting, displayName);
  const arrival = await beginArrival(h, sessionToken);
  if (arrival.status !== 201) {
    throw new Error(`begin arrival failed: ${arrival.status} ${JSON.stringify(arrival.body)}`);
  }
  return { meeting, sessionToken };
}

/** An admitted HOST via the 002 host-join → meeting_host session token (R6 seam). */
export async function admittedHost(
  h: Harness,
  org: TestOrg,
  ownerToken: string,
): Promise<{ meeting: CreatedMeeting; hostToken: string }> {
  const meeting = await createWaitingRoomMeeting(h, org, ownerToken, {
    admissionPolicy: 'OPEN',
  });
  const hostToken = await hostSession(h, meeting);
  // A link host on an OPEN meeting is admitted directly when they begin arrival.
  const arrival = await beginArrival(h, hostToken);
  if (arrival.status !== 201) {
    throw new Error(`host begin arrival failed: ${arrival.status} ${JSON.stringify(arrival.body)}`);
  }
  return { meeting, hostToken };
}

// --- media REST helpers ------------------------------------------------------

export async function mintMediaToken(
  h: Harness,
  sessionToken: string,
  deviceLabel?: string,
) {
  return api(h, 'POST', '/session/media-token', {
    body: { sessionToken, ...(deviceLabel !== undefined ? { deviceLabel } : {}) },
  });
}

export async function renewMediaToken(h: Harness, sessionToken: string) {
  return api(h, 'POST', '/session/media-token/renew', { body: { sessionToken } });
}

export async function getRoom(h: Harness, sessionToken: string, meetingId: string) {
  return api(h, 'GET', `/session/${meetingId}/room`, { token: sessionToken });
}

export async function connectSession(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  body: { connectionState?: 'CONNECTED' | 'RECONNECTING'; hasMicCapability?: boolean } = {},
) {
  return api(h, 'POST', `/session/${meetingId}/connect`, {
    body: { sessionToken, ...body },
  });
}

export async function updateSelf(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  body: Record<string, unknown>,
) {
  return api(h, 'PATCH', `/session/${meetingId}/self`, {
    body: { sessionToken, ...body },
  });
}

export async function leaveSession(h: Harness, sessionToken: string, meetingId: string) {
  return api(h, 'POST', `/session/${meetingId}/leave`, { body: { sessionToken } });
}

export async function setMode(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  mode: string,
  expectedMode?: string,
) {
  return api(h, 'POST', `/session/${meetingId}/mode`, {
    body: { sessionToken, mode, ...(expectedMode !== undefined ? { expectedMode } : {}) },
  });
}

export async function readStaffRoster(
  h: Harness,
  org: TestOrg,
  meetingId: string,
  token: string,
) {
  return api(h, 'GET', `/orgs/${org.orgId}/session/${meetingId}/roster`, { token });
}

// --- feature 005 screen-share REST helpers -----------------------------------

/** Bring a host onto the media plane so they are a roster participant (presenter). */
export async function connectedHost(
  h: Harness,
  org: TestOrg,
  ownerToken: string,
): Promise<{ meeting: CreatedMeeting; hostToken: string; participantId: string }> {
  const { meeting, hostToken } = await admittedHost(h, org, ownerToken);
  await mintMediaToken(h, hostToken);
  await connectSession(h, hostToken, meeting.id);
  const session = await h.prisma.mediaSession.findFirstOrThrow({
    where: { meetingId: meeting.id },
  });
  const row = await h.prisma.participantMediaState.findFirstOrThrow({
    where: { mediaSessionId: session.id, accountId: { not: null } },
  });
  return { meeting, hostToken, participantId: row.id };
}

/** Bring an admitted participant onto the media plane (connected roster member). */
export async function connectedParticipant(
  h: Harness,
  org: TestOrg,
  ownerToken: string,
  displayName = 'Sharer',
): Promise<{ meeting: CreatedMeeting; sessionToken: string; participantId: string }> {
  const { meeting, sessionToken } = await admittedParticipant(h, org, ownerToken, displayName);
  await mintMediaToken(h, sessionToken);
  await connectSession(h, sessionToken, meeting.id);
  const session = await h.prisma.mediaSession.findFirstOrThrow({
    where: { meetingId: meeting.id },
  });
  const row = await h.prisma.participantMediaState.findFirstOrThrow({
    where: { mediaSessionId: session.id, displayName },
  });
  return { meeting, sessionToken, participantId: row.id };
}

/** Add another admitted+connected participant to an existing meeting. */
export async function joinParticipant(
  h: Harness,
  meeting: CreatedMeeting,
  displayName: string,
): Promise<{ sessionToken: string; participantId: string }> {
  const sessionToken = await participantSession(h, meeting, displayName);
  await beginArrival(h, sessionToken);
  await mintMediaToken(h, sessionToken);
  await connectSession(h, sessionToken, meeting.id);
  const session = await h.prisma.mediaSession.findFirstOrThrow({
    where: { meetingId: meeting.id },
  });
  const row = await h.prisma.participantMediaState.findFirstOrThrow({
    where: { mediaSessionId: session.id, displayName },
  });
  return { sessionToken, participantId: row.id };
}

export async function getShare(h: Harness, sessionToken: string, meetingId: string) {
  return api(h, 'GET', `/session/${meetingId}/share`, { token: sessionToken });
}

export async function startShare(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  contentType: 'SCREEN' | 'WINDOW' | 'TAB' = 'SCREEN',
) {
  return api(h, 'POST', `/session/${meetingId}/share/start`, {
    body: { sessionToken, contentType },
  });
}

export async function stopShare(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  shareEventId?: string,
) {
  return api(h, 'POST', `/session/${meetingId}/share/stop`, {
    body: { sessionToken, ...(shareEventId !== undefined ? { shareEventId } : {}) },
  });
}

export async function setSharePolicy(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  permissionMode: 'HOST_ONLY' | 'EXPLICIT_GRANT' | 'ALL_PARTICIPANTS',
) {
  return api(h, 'POST', `/session/${meetingId}/share/permission/policy`, {
    body: { sessionToken, permissionMode },
  });
}

export async function grantSharePermission(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  participantId: string,
) {
  return api(h, 'POST', `/session/${meetingId}/share/permission/grant`, {
    body: { sessionToken, participantId },
  });
}

export async function revokeSharePermission(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  participantId: string,
) {
  return api(h, 'POST', `/session/${meetingId}/share/permission/revoke`, {
    body: { sessionToken, participantId },
  });
}

export async function requestShare(h: Harness, sessionToken: string, meetingId: string) {
  return api(h, 'POST', `/session/${meetingId}/share/request`, {
    body: { sessionToken },
  });
}

export async function decideShareRequest(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  shareEventId: string,
  decision: 'GRANT' | 'DENY',
) {
  return api(h, 'POST', `/session/${meetingId}/share/request/${shareEventId}/decision`, {
    body: { sessionToken, decision },
  });
}

export async function cancelShareRequest(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  shareEventId: string,
) {
  return api(h, 'POST', `/session/${meetingId}/share/request/${shareEventId}/cancel`, {
    body: { sessionToken },
  });
}

export async function setSpotlight(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  spotlightParticipantId: string | null,
) {
  return api(h, 'POST', `/session/${meetingId}/share/spotlight`, {
    body: { sessionToken, spotlightParticipantId },
  });
}

/** Re-export common meeting helpers used by media specs. */
export {
  createMeeting,
  hostJoin,
  hostLink,
  participantJoin,
  participantLink,
  type CreatedMeeting,
};
