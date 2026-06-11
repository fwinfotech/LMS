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
  | 'guest_session';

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
}
