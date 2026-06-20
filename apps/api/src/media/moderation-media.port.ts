import { Injectable } from '@nestjs/common';

/**
 * Feature 027 — the MEDIA-EFFECT seam for in-meeting moderation (plan §"Control-plane
 * vs media-effect split"). The control plane (ParticipantMediaState force-mute marker,
 * eject → DISCONNECTED, LobbyArrival.EJECTED, audit, realtime delta) is server-
 * authoritative and commits WITHOUT a live SFU (FR-007). The actual SFU mute /
 * removeParticipant is a BEST-EFFORT side effect behind this port. The default
 * adapter is a non-connecting mock (records the calls, no live RoomServiceClient);
 * a live LiveKit RoomServiceClient binding is a flagged follow-up, gated on an env
 * flag and NEVER required by the suite (the feature-005 revoke precedent — revoke
 * stops a share in the control plane with no live SFU effect).
 */
export interface ModerationMediaPort {
  /** Best-effort: mute the participant's published audio at the SFU. */
  forceMute(input: {
    roomName: string;
    identity: string;
  }): Promise<void>;

  /** Best-effort: disconnect the participant from the SFU room (eject). */
  forceDisconnect(input: {
    roomName: string;
    identity: string;
  }): Promise<void>;
}

export const MODERATION_MEDIA_PORT = Symbol('MODERATION_MEDIA_PORT');

/**
 * The safe default {@link ModerationMediaPort}: records every force-mute /
 * force-disconnect call so a test can assert the media effect was requested, and
 * NEVER opens an SFU connection. The control plane is authoritative; this adapter
 * is a no-op against any live server (the MediaServerPort LocalLiveKitAdapter
 * precedent — compute locally, never connect).
 */
@Injectable()
export class MockModerationMediaAdapter implements ModerationMediaPort {
  readonly forceMutes: { roomName: string; identity: string }[] = [];
  readonly forceDisconnects: { roomName: string; identity: string }[] = [];

  async forceMute(input: { roomName: string; identity: string }): Promise<void> {
    this.forceMutes.push(input);
  }

  async forceDisconnect(input: {
    roomName: string;
    identity: string;
  }): Promise<void> {
    this.forceDisconnects.push(input);
  }
}
