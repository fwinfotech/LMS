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
} from './dto/session-events.dto.js';
import type {
  RoomModeDto,
  RosterEntryDto,
  SessionRoomDto,
} from './dto/session-room.dto.js';
import type { SessionRealtimePort } from './session-realtime.port.js';

/**
 * Default {@link SessionRealtimePort} when the socket.io `/session` gateway is
 * NOT mounted (`SESSION_REALTIME_ENABLED=false`). The REST plane stays
 * authoritative; clients fall back to the REST poll. Every method is a no-op so
 * services publish freely without a live socket (R8). The gateway replaces this
 * binding when realtime is enabled.
 */
@Injectable()
export class NoopSessionRealtimeAdapter implements SessionRealtimePort {
  participantJoined(meetingId: string, entry: RosterEntryDto): void {
    void meetingId;
    void entry;
  }
  participantState(meetingId: string, delta: ParticipantStateDelta): void {
    void meetingId;
    void delta;
  }
  participantLeft(meetingId: string, participantId: string): void {
    void meetingId;
    void participantId;
  }
  modeChanged(meetingId: string, mode: RoomModeDto): void {
    void meetingId;
    void mode;
  }
  roomState(meetingId: string, room: SessionRoomDto): void {
    void meetingId;
    void room;
  }
  rosterReconciled(meetingId: string, removed: string[]): void {
    void meetingId;
    void removed;
  }
  shareState(meetingId: string, delta: ShareStateDelta): void {
    void meetingId;
    void delta;
  }
  shareStarted(meetingId: string, payload: ShareStartedPayload): void {
    void meetingId;
    void payload;
  }
  shareStopped(
    meetingId: string,
    payload: { shareEventId: string; endReason: string },
  ): void {
    void meetingId;
    void payload;
  }
  shareRequest(meetingId: string, payload: ShareRequestPayload): void {
    void meetingId;
    void payload;
  }
  chatMessage(meetingId: string, payload: ChatMessagePayload): void {
    void meetingId;
    void payload;
  }
  chatAnnouncement(meetingId: string, payload: ChatMessagePayload): void {
    void meetingId;
    void payload;
  }
  chatPrivate(
    meetingId: string,
    recipientKeys: readonly string[],
    payload: ChatMessagePayload,
  ): void {
    void meetingId;
    void recipientKeys;
    void payload;
  }
  chatState(meetingId: string, delta: ChatStateDelta): void {
    void meetingId;
    void delta;
  }
  chatDeleted(
    meetingId: string,
    recipientKeys: readonly string[] | null,
    payload: ChatDeletedPayload,
  ): void {
    void meetingId;
    void recipientKeys;
    void payload;
  }
  breakoutState(meetingId: string, delta: BreakoutStateDelta): void {
    void meetingId;
    void delta;
  }
  breakoutMoved(
    meetingId: string,
    identityKeys: readonly string[],
    payload: BreakoutMovedPayload,
  ): void {
    void meetingId;
    void identityKeys;
    void payload;
  }
  breakoutClosingWarning(
    meetingId: string,
    identityKeys: readonly string[],
    payload: BreakoutClosingWarningPayload,
  ): void {
    void meetingId;
    void identityKeys;
    void payload;
  }
  breakoutReturned(
    meetingId: string,
    identityKeys: readonly string[] | null,
    payload: BreakoutReturnedPayload,
  ): void {
    void meetingId;
    void identityKeys;
    void payload;
  }
  recordingState(meetingId: string, delta: RecordingStateDelta): void {
    void meetingId;
    void delta;
  }
  handRaised(meetingId: string, payload: HandRaisePayload): void {
    void meetingId;
    void payload;
  }
  handLowered(meetingId: string, payload: HandRaisePayload): void {
    void meetingId;
    void payload;
  }
  abuseReported(meetingId: string, payload: AbuseReportedPayload): void {
    void meetingId;
    void payload;
  }
  privilegeState(meetingId: string, delta: PrivilegeStateDelta): void {
    void meetingId;
    void delta;
  }
  pollState(meetingId: string, payload: PollStatePayload): void {
    void meetingId;
    void payload;
  }
  pollResults(meetingId: string, payload: PollResultsPayload): void {
    void meetingId;
    void payload;
  }
  qaQuestion(meetingId: string, payload: QaQuestionPayload): void {
    void meetingId;
    void payload;
  }
  reactionBurst(meetingId: string, payload: ReactionBurstPayload): void {
    void meetingId;
    void payload;
  }
}
