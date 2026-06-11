import { Injectable } from '@nestjs/common';
import type {
  ParticipantStateDelta,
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
}
