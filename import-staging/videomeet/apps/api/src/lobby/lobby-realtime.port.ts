import type {
  ArrivalFlagDto,
  ArrivalViewDto,
} from './dto/admission.dto.js';
import type { ArrivalSelfDto } from './dto/arrivals.dto.js';
import type { RoomStateDto } from './dto/room.dto.js';

/**
 * T022 — the real-time transport seam (R1/R2). The lobby services publish
 * committed REST deltas through this port; the default adapter is the
 * socket.io `/lobby` gateway (T092) and tests bind a recording in-memory
 * adapter so the suite never opens a socket. The channel is **push-only** —
 * it carries no mutations (every authoritative write is a REST endpoint).
 *
 * `arrivalWaiting` carries BOTH role projections because the staff room has
 * host and assistant subscribers that must see different fields (the assistant
 * projection withholds host-only intake — FR-024); the gateway routes each
 * projection to the right subscriber, the recording adapter keeps both.
 */
export interface ArrivalWaitingDelta {
  readonly hostView: ArrivalViewDto;
  readonly assistantView: ArrivalViewDto;
}

export interface ArrivalDecidedDelta {
  readonly arrivalId: string;
  readonly state: 'WAITING' | 'ADMITTED' | 'DENIED' | 'LEFT' | 'EJECTED';
  readonly decision: ArrivalViewDto['decision'];
}

export interface LobbyRealtimePort {
  /** A new arrival appeared in the staff queue (FR-019/FR-021). */
  arrivalWaiting(meetingId: string, delta: ArrivalWaitingDelta): void;
  /** Admit/deny/auto-admit/re-admit/override updated a row (FR-033). */
  arrivalDecided(meetingId: string, delta: ArrivalDecidedDelta): void;
  /** Abandon/idle-sweep removed a row (FR-005). */
  arrivalLeft(meetingId: string, arrivalId: string): void;
  /** Lock/unlock/host-present changed the room (FR-033). */
  roomChanged(meetingId: string, room: RoomStateDto): void;
  /** An assistant/host annotation was surfaced (US4-AS5). */
  flagAdded(meetingId: string, flag: ArrivalFlagDto): void;
  /** The waiting person's own status flipped (FR-002/SC-002). */
  arrivalSelfState(arrivalId: string, self: ArrivalSelfDto): void;
}

export const LOBBY_REALTIME_PORT = Symbol('LOBBY_REALTIME_PORT');
