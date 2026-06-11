import { Inject, Injectable } from '@nestjs/common';
import { MediaParticipantRole } from '@repo/database';
import { AccessToken, TrackSource } from 'livekit-server-sdk';
import { API_ENV, type ApiEnv } from '../config/env.js';

/**
 * T017 — the SFU (LiveKit) token-mint seam (R1/R7, plan "MediaServerPort"). The
 * media service calls {@link MediaServerPort.mintToken} ONLY after admission
 * (003) succeeds; the default {@link LocalLiveKitAdapter} computes a room-scoped,
 * role-scoped, short-lived access token with `livekit-server-sdk`'s `AccessToken`
 * and **never opens a connection**. `serverUrl` is `LIVEKIT_URL` or `null` when
 * empty (dev/test ⇒ the client renders "media plane unavailable"). Tests bind a
 * recording/mock adapter so no token crypto/SDK network runs in the suite if
 * undesired — the SFU is never contacted by the gate suite.
 */

/** The LiveKit grant capabilities derived from a participant's media role (R7). */
export interface MediaGrant {
  readonly canPublish: boolean;
  readonly canSubscribe: boolean;
  readonly canPublishData: boolean;
  /**
   * Feature 005 — the separately-authorized screen-share publish capability
   * (research C7). The BASE 004 credential never carries it (default-deny); only
   * an authorized share-start mints a credential with this `true` for that one
   * room+identity. Layered on the existing role→grant mapping, not a new scheme.
   */
  readonly canPublishScreenShare: boolean;
}

export interface MintTokenInput {
  readonly roomName: string;
  readonly identity: string;
  readonly displayName: string;
  readonly participantRole: MediaParticipantRole;
  readonly ttlSec: number;
  /**
   * Feature 005 — when true the minted credential carries the screen-share publish
   * capability (an authorized share-start). Defaults to false: the base 004
   * credential never authorizes a share track (default-deny, Articles I/VI).
   */
  readonly canPublishScreenShare?: boolean;
}

export interface MintedToken {
  readonly token: string;
  readonly serverUrl: string | null;
  readonly expiresAt: Date;
}

export interface MediaServerPort {
  mintToken(input: MintTokenInput): Promise<MintedToken>;
}

export const MEDIA_SERVER_PORT = Symbol('MEDIA_SERVER_PORT');

/**
 * The single role→grant mapping (R7, contracts/media-access.md). Host/participant
 * publish+subscribe; observer subscribe-only (no disruptive publish). This is the
 * one place a role becomes a grant so no caller can over-grant.
 */
export function grantForRole(role: MediaParticipantRole): MediaGrant {
  switch (role) {
    case 'HOST':
    case 'PARTICIPANT':
      return {
        canPublish: true,
        canSubscribe: true,
        canPublishData: true,
        canPublishScreenShare: false, // default-deny; only a share-start augments it (005)
      };
    case 'OBSERVER':
      return {
        canPublish: false,
        canSubscribe: true,
        canPublishData: false,
        canPublishScreenShare: false,
      };
  }
}

/**
 * Default binding: compute a role-scoped LiveKit token locally; NEVER connect.
 * When `LIVEKIT_API_SECRET` is empty (dev/test) a local dev secret is used so
 * `toJwt()` still produces a real, locally-signed token — it is never presented
 * to a live server because `serverUrl` is `null` in that mode. The token and the
 * secret are redacted in logs (Article XIII); the token is never persisted.
 */
@Injectable()
export class LocalLiveKitAdapter implements MediaServerPort {
  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  async mintToken(input: MintTokenInput): Promise<MintedToken> {
    const apiKey = this.env.livekitApiKey || 'devkey';
    // A non-empty secret is required to sign; use a local dev secret when unset.
    const apiSecret =
      this.env.livekitApiSecret || 'dev-local-livekit-secret-not-for-production';
    const baseGrant = grantForRole(input.participantRole);
    const grant: MediaGrant = {
      ...baseGrant,
      // Feature 005: an authorized share-start augments the credential with the
      // screen-share publish capability (research C7). Default-deny otherwise.
      canPublishScreenShare:
        input.canPublishScreenShare === true && baseGrant.canPublish,
    };
    const expiresAt = new Date(Date.now() + input.ttlSec * 1000);

    const accessToken = new AccessToken(apiKey, apiSecret, {
      identity: input.identity,
      name: input.displayName,
      ttl: `${input.ttlSec}s`,
    });
    // The grant is scoped to EXACTLY one room (org-namespaced) and bound to the
    // identity — a credential cannot reach another room/org or be used by another
    // party (FR-025/SC-009). When the screen-share capability is granted the
    // credential's publishable track sources include the screen-share sources;
    // the base credential constrains sources to camera/microphone (no share track
    // can be published without the control plane's explicit authorization).
    accessToken.addGrant({
      roomJoin: true,
      room: input.roomName,
      canPublish: grant.canPublish,
      canSubscribe: grant.canSubscribe,
      canPublishData: grant.canPublishData,
      ...(grant.canPublish
        ? {
            canPublishSources: grant.canPublishScreenShare
              ? [
                  TrackSource.CAMERA,
                  TrackSource.MICROPHONE,
                  TrackSource.SCREEN_SHARE,
                  TrackSource.SCREEN_SHARE_AUDIO,
                ]
              : [TrackSource.CAMERA, TrackSource.MICROPHONE],
          }
        : {}),
    });
    const token = await accessToken.toJwt();

    return {
      token,
      serverUrl: this.env.livekitUrl !== '' ? this.env.livekitUrl : null,
      expiresAt,
    };
  }
}
