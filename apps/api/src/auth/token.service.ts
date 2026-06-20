import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { jwtVerify, SignJWT, type JWTPayload } from 'jose';
import { API_ENV, type ApiEnv } from '../config/env.js';

/**
 * T020 — jose HS256 JWTs with distinct `purpose` claims so a token can never
 * be replayed across flows (research R7/R15). Access tokens carry ONLY
 * sub/sid — no role or org claims; the DB is the per-request authority,
 * which is what makes FR-011/FR-016 immediate.
 */
export type TokenPurpose =
  | 'access'
  | 'mfa_challenge'
  | 'guest_join'
  | 'guest_session'
  | 'meeting_host'
  | 'meeting_participant'
  | 'recording_access'
  | 'file_upload'
  | 'file_access'
  | 'public_api';

export interface AccessTokenPayload {
  sub: string; // accountId
  sid: string; // sessionId
}

export interface MfaChallengePayload {
  sub: string; // accountId
}

export interface GuestJoinPayload {
  jti: string; // GuestJoinAuthorization id
  org: string;
  meetingRef: string;
}

export interface GuestSessionPayload {
  sub: string; // guestIdentityId
  org: string;
  meetingRef: string;
}

/**
 * Feature 002 (R3) — a meeting join token. The DB `JoinLink` row is
 * authoritative on every use (window + revocation re-checked); the token is
 * convenience only and carries the `purpose` discipline so a participant
 * token can never be replayed on a host flow.
 */
export interface MeetingJoinPayload {
  mid: string; // meetingId
  oid?: string | undefined; // occurrenceId (per-occurrence scope) or undefined
  org: string;
  role: 'HOST' | 'PARTICIPANT';
  // Feature 028 — OPTIONAL access-hardening HINTS (additive). These are convenience
  // flags ONLY; the DB columns on the JoinLink row are authoritative for the passcode
  // + binding gates (verify() re-reads them). A forged/absent claim cannot bypass a
  // configured gate, and a present claim cannot impose one — the DB decides (FR-002).
  bnd?: string | undefined; // boundInviteeId hint (the link is bound to this invitee)
  pcr?: boolean | undefined; // a passcode is required for this link hint
}

/**
 * Feature 008 (FR-012) — a signed, expiring, SINGLE-RECORDING-scoped access token.
 * Minted with the EXISTING jose HS256 key (no new crypto scheme, the 002/004
 * pattern). The serve endpoint re-verifies the signature + the recordingId + the
 * org claim + the capability + the expiry on EVERY fetch, so a forged / expired /
 * cross-recording / cross-org token presented directly is refused. The raw token
 * lives only in the issued URL; the DB stores only its sha256 hash.
 */
export interface RecordingAccessPayload {
  rid: string; // recordingId (single-recording scope)
  org: string; // organizationId (tenant scope, re-checked server-side)
  cap: 'VIEW' | 'DOWNLOAD'; // the granted capability
}

/**
 * Feature 010 (FR-002) — a signed, scoped, single-use, expiring UPLOAD-TARGET token.
 * Minted with the EXISTING jose HS256 key (no new crypto scheme, the 002/004/008
 * pattern). The PUT re-verifies the signature + the fileId + the org claim + the
 * expiry on every call, and the FileUploadAuthorization (keyed by the token hash) is
 * re-checked unconsumed + unexpired. The raw token lives only in the issued URL.
 */
export interface FileUploadPayload {
  fid: string; // fileId (single-file scope)
  uaid: string; // uploadAuthorizationId
  org: string; // organizationId (tenant scope, re-checked server-side)
}

/**
 * Feature 010 (FR-012) — a signed, expiring, SINGLE-FILE access token. The serve
 * endpoint re-verifies the signature + the fileId + the versionId + the org claim +
 * the capability + the expiry on every fetch, so a forged / expired / cross-file /
 * cross-org token presented directly is refused. The raw token lives only in the URL.
 */
export interface FileAccessPayload {
  fid: string; // fileId (single-file scope)
  vid: string; // fileVersionId
  org: string; // organizationId (tenant scope, re-checked server-side)
  cap: 'VIEW' | 'DOWNLOAD'; // the granted capability
  // The subject the URL was issued to (so the serve re-checks THIS viewer's live
  // grant — a revoked grant makes the in-flight URL stop working, FR-012 — and
  // attributes the use correctly). Exactly one of sub/gst is set.
  sub?: string | undefined; // grantee accountId
  gst?: string | undefined; // grantee guestIdentityId
  rk: string; // the grantee's resolvedIdentityKey
}

// T015 (feature 004): the media-access path CONSUMES the `meeting_host` and
// `guest_session` purposes below — it mints no new join token (plan "Owned
// capability"). The media controllers verify these in-handler exactly as
// lobby.controller.ts / join.controller.ts do (R6); no new token purpose is added.
const MEETING_HOST_SESSION_TTL_SECONDS = 60 * 60; // short-lived host-scoped token (features 003/004)

const MFA_CHALLENGE_TTL_SECONDS = 5 * 60;

@Injectable()
export class TokenService {
  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  get accessTokenTtlSeconds(): number {
    return this.env.accessTokenTtlMin * 60;
  }

  private async sign(
    purpose: TokenPurpose,
    claims: Record<string, string>,
    expiresAt: Date,
  ): Promise<string> {
    return new SignJWT({ ...claims, purpose })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
      .sign(this.env.jwtSecret);
  }

  private async verify(
    token: string,
    purpose: TokenPurpose,
  ): Promise<JWTPayload | null> {
    try {
      const { payload } = await jwtVerify(token, this.env.jwtSecret);
      if (payload['purpose'] !== purpose) return null;
      return payload;
    } catch {
      return null;
    }
  }

  async signAccessToken(payload: AccessTokenPayload): Promise<string> {
    const expiresAt = new Date(Date.now() + this.accessTokenTtlSeconds * 1000);
    return this.sign(
      'access',
      { sub: payload.sub, sid: payload.sid },
      expiresAt,
    );
  }

  async verifyAccessToken(token: string): Promise<AccessTokenPayload | null> {
    const payload = await this.verify(token, 'access');
    if (
      payload === null ||
      typeof payload.sub !== 'string' ||
      typeof payload['sid'] !== 'string'
    ) {
      return null;
    }
    return { sub: payload.sub, sid: payload['sid'] };
  }

  async signMfaChallengeToken(accountId: string): Promise<string> {
    const expiresAt = new Date(Date.now() + MFA_CHALLENGE_TTL_SECONDS * 1000);
    return this.sign('mfa_challenge', { sub: accountId }, expiresAt);
  }

  /**
   * Feature 008 — sign a single-recording-scoped access token expiring at
   * `expiresAt` (issuedAt + RECORDING_ACCESS_URL_TTL_SEC). The claims (recordingId,
   * org, capability) + the `purpose` discipline mean it can never be replayed on
   * another flow / recording / org (FR-012).
   */
  async signRecordingAccessToken(
    payload: RecordingAccessPayload,
    expiresAt: Date,
  ): Promise<string> {
    return this.sign(
      'recording_access',
      { rid: payload.rid, org: payload.org, cap: payload.cap },
      expiresAt,
    );
  }

  /**
   * Feature 008 — verify a recording access token: the signature (existing key),
   * the `purpose`, and the claim shape. Returns the claims, or null on a forged /
   * wrong-purpose / malformed / EXPIRED token (jwtVerify rejects an elapsed exp).
   */
  async verifyRecordingAccessToken(
    token: string,
  ): Promise<RecordingAccessPayload | null> {
    const payload = await this.verify(token, 'recording_access');
    if (
      payload === null ||
      typeof payload['rid'] !== 'string' ||
      typeof payload['org'] !== 'string' ||
      (payload['cap'] !== 'VIEW' && payload['cap'] !== 'DOWNLOAD')
    ) {
      return null;
    }
    return {
      rid: payload['rid'],
      org: payload['org'],
      cap: payload['cap'],
    };
  }

  /**
   * Feature 010 — sign a single-file-scoped UPLOAD-TARGET token expiring at
   * `expiresAt` (issuedAt + FILE_UPLOAD_URL_TTL_SEC). The claims (fileId, the
   * authorization id, org) + the `purpose` discipline mean it can never be replayed
   * on another flow / file / org (FR-002).
   */
  async signFileUploadToken(
    payload: FileUploadPayload,
    expiresAt: Date,
  ): Promise<string> {
    return this.sign(
      'file_upload',
      { fid: payload.fid, uaid: payload.uaid, org: payload.org },
      expiresAt,
    );
  }

  /** Verify a file upload token; null on a forged / wrong-purpose / malformed / EXPIRED token. */
  async verifyFileUploadToken(token: string): Promise<FileUploadPayload | null> {
    const payload = await this.verify(token, 'file_upload');
    if (
      payload === null ||
      typeof payload['fid'] !== 'string' ||
      typeof payload['uaid'] !== 'string' ||
      typeof payload['org'] !== 'string'
    ) {
      return null;
    }
    return { fid: payload['fid'], uaid: payload['uaid'], org: payload['org'] };
  }

  /**
   * Feature 010 — sign a single-file-scoped ACCESS token expiring at `expiresAt`
   * (issuedAt + FILE_ACCESS_URL_TTL_SEC). The claims (fileId, versionId, org,
   * capability) + the `purpose` discipline mean it can never be replayed on another
   * flow / file / version / org (FR-012).
   */
  async signFileAccessToken(
    payload: FileAccessPayload,
    expiresAt: Date,
  ): Promise<string> {
    return this.sign(
      'file_access',
      {
        fid: payload.fid,
        vid: payload.vid,
        org: payload.org,
        cap: payload.cap,
        rk: payload.rk,
        ...(payload.sub !== undefined ? { sub: payload.sub } : {}),
        ...(payload.gst !== undefined ? { gst: payload.gst } : {}),
      },
      expiresAt,
    );
  }

  /** Verify a file access token; null on a forged / wrong-purpose / malformed / EXPIRED token. */
  async verifyFileAccessToken(token: string): Promise<FileAccessPayload | null> {
    const payload = await this.verify(token, 'file_access');
    if (
      payload === null ||
      typeof payload['fid'] !== 'string' ||
      typeof payload['vid'] !== 'string' ||
      typeof payload['org'] !== 'string' ||
      typeof payload['rk'] !== 'string' ||
      (payload['cap'] !== 'VIEW' && payload['cap'] !== 'DOWNLOAD')
    ) {
      return null;
    }
    return {
      fid: payload['fid'],
      vid: payload['vid'],
      org: payload['org'],
      cap: payload['cap'],
      rk: payload['rk'],
      sub: typeof payload['sub'] === 'string' ? payload['sub'] : undefined,
      gst: typeof payload['gst'] === 'string' ? payload['gst'] : undefined,
    };
  }

  async verifyMfaChallengeToken(
    token: string,
  ): Promise<MfaChallengePayload | null> {
    const payload = await this.verify(token, 'mfa_challenge');
    if (payload === null || typeof payload.sub !== 'string') return null;
    return { sub: payload.sub };
  }

  async signGuestJoinToken(
    payload: GuestJoinPayload,
    expiresAt: Date,
  ): Promise<string> {
    return this.sign(
      'guest_join',
      { jti: payload.jti, org: payload.org, meetingRef: payload.meetingRef },
      expiresAt,
    );
  }

  async verifyGuestJoinToken(token: string): Promise<GuestJoinPayload | null> {
    const payload = await this.verify(token, 'guest_join');
    if (
      payload === null ||
      typeof payload.jti !== 'string' ||
      typeof payload['org'] !== 'string' ||
      typeof payload['meetingRef'] !== 'string'
    ) {
      return null;
    }
    return {
      jti: payload.jti,
      org: payload['org'],
      meetingRef: payload['meetingRef'],
    };
  }

  async signGuestSessionToken(
    payload: GuestSessionPayload,
    expiresAt: Date,
  ): Promise<string> {
    return this.sign(
      'guest_session',
      { sub: payload.sub, org: payload.org, meetingRef: payload.meetingRef },
      expiresAt,
    );
  }

  async verifyGuestSessionToken(
    token: string,
  ): Promise<GuestSessionPayload | null> {
    const payload = await this.verify(token, 'guest_session');
    if (
      payload === null ||
      typeof payload.sub !== 'string' ||
      typeof payload['org'] !== 'string' ||
      typeof payload['meetingRef'] !== 'string'
    ) {
      return null;
    }
    return {
      sub: payload.sub,
      org: payload['org'],
      meetingRef: payload['meetingRef'],
    };
  }

  /**
   * Mint a scoped meeting join token (R3). `role` selects the purpose so the
   * two flows cannot be crossed; `validUntil` is the JoinLink window close.
   */
  async signMeetingJoinToken(
    payload: MeetingJoinPayload,
    validUntil: Date,
  ): Promise<string> {
    return this.sign(
      payload.role === 'HOST' ? 'meeting_host' : 'meeting_participant',
      {
        mid: payload.mid,
        org: payload.org,
        role: payload.role,
        // A per-link nonce: HS256 is deterministic, so two links for the same
        // scope minted in the same second would otherwise collide on tokenHash.
        jti: randomUUID(),
        ...(payload.oid !== undefined ? { oid: payload.oid } : {}),
        // Feature 028 — optional access-hardening HINTS (additive; DB is authoritative).
        ...(payload.bnd !== undefined ? { bnd: payload.bnd } : {}),
        ...(payload.pcr === true ? { pcr: 'true' } : {}),
      },
      validUntil,
    );
  }

  /**
   * Verify a meeting join token for an EXPECTED role/purpose. Returns null on
   * bad signature, wrong purpose, or shape mismatch — the caller then maps to
   * the typed JOIN_LINK_INVALID error and re-checks the DB row.
   */
  async verifyMeetingJoinToken(
    token: string,
    expectedRole: 'HOST' | 'PARTICIPANT',
  ): Promise<MeetingJoinPayload | null> {
    const purpose =
      expectedRole === 'HOST' ? 'meeting_host' : 'meeting_participant';
    const payload = await this.verify(token, purpose);
    if (
      payload === null ||
      typeof payload['mid'] !== 'string' ||
      typeof payload['org'] !== 'string' ||
      payload['role'] !== expectedRole
    ) {
      return null;
    }
    const oid = payload['oid'];
    const bnd = payload['bnd'];
    return {
      mid: payload['mid'],
      org: payload['org'],
      role: expectedRole,
      oid: typeof oid === 'string' ? oid : undefined,
      // Feature 028 — surface the optional HINTS to callers (DB still authoritative).
      bnd: typeof bnd === 'string' ? bnd : undefined,
      pcr: payload['pcr'] === 'true' ? true : undefined,
    };
  }

  /**
   * Feature 019 (US1) — sign a short-lived public-API access token for an OAuth
   * client-credentials grant. The claims (credentialId, org) + the `purpose`
   * discipline mean it can never be replayed on a human-session flow; the
   * MachineAuthGuard re-checks the credential status on every call (DB-authoritative
   * revocation, the AuthGuard precedent).
   */
  async signPublicApiToken(
    payload: { credentialId: string; org: string },
    expiresAt: Date,
  ): Promise<string> {
    return this.sign(
      'public_api',
      { cid: payload.credentialId, org: payload.org },
      expiresAt,
    );
  }

  /** Verify a public-API token; null on a forged / wrong-purpose / malformed / EXPIRED token. */
  async verifyPublicApiToken(
    token: string,
  ): Promise<{ credentialId: string; org: string } | null> {
    const payload = await this.verify(token, 'public_api');
    if (
      payload === null ||
      typeof payload['cid'] !== 'string' ||
      typeof payload['org'] !== 'string'
    ) {
      return null;
    }
    return { credentialId: payload['cid'], org: payload['org'] };
  }

  /** A short-lived host-scoped session token handed to features 003/004. */
  async signMeetingHostSessionToken(
    payload: MeetingJoinPayload,
  ): Promise<string> {
    const expiresAt = new Date(
      Date.now() + MEETING_HOST_SESSION_TTL_SECONDS * 1000,
    );
    return this.sign(
      'meeting_host',
      {
        mid: payload.mid,
        org: payload.org,
        role: 'HOST',
        ...(payload.oid !== undefined ? { oid: payload.oid } : {}),
        scope: 'session',
      },
      expiresAt,
    );
  }
}
