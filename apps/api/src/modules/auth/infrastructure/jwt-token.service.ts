import { Injectable } from '@nestjs/common';
import jwt from 'jsonwebtoken';

import { AppConfigService } from '../../../config/app-config.service';
import type {
  AccessClaims,
  MfaChallengePayload,
  RefreshPayload,
  TokenService,
} from '../domain/ports';

const ACCESS_TTL_S = 15 * 60;
const REFRESH_TTL_S = 30 * 24 * 60 * 60;
// The MFA step-up window: just long enough for the member to read a code from their authenticator.
const MFA_CHALLENGE_TTL_S = 5 * 60;

@Injectable()
export class JwtTokenService implements TokenService {
  constructor(private readonly config: AppConfigService) {}

  signAccess(claims: AccessClaims): string {
    return jwt.sign({ tenantId: claims.tenantId, role: claims.role }, this.config.jwtAccessSecret, {
      subject: claims.sub,
      expiresIn: ACCESS_TTL_S,
    });
  }

  signRefresh(payload: RefreshPayload): string {
    return jwt.sign(payload, this.config.jwtRefreshSecret, { expiresIn: REFRESH_TTL_S });
  }

  verifyAccess(token: string): AccessClaims {
    const d = jwt.verify(token, this.config.jwtAccessSecret, {
      algorithms: ['HS256'],
    }) as jwt.JwtPayload;
    return { sub: String(d.sub), tenantId: String(d.tenantId), role: String(d.role) };
  }

  verifyRefresh(token: string): RefreshPayload {
    const d = jwt.verify(token, this.config.jwtRefreshSecret, {
      algorithms: ['HS256'],
    }) as jwt.JwtPayload;
    return {
      sessionId: String(d.sessionId),
      familyId: String(d.familyId),
      jti: String(d.jti),
      tenantId: String(d.tenantId),
    };
  }

  // The MFA challenge token is signed with the REFRESH secret (never the access secret), so it can never
  // be presented as a bearer access token to the JwtAuthGuard; the `scope` claim is asserted on verify so
  // a refresh token can never masquerade as a challenge either. Fail-closed on any mismatch/expiry.
  signMfaChallenge(payload: MfaChallengePayload): string {
    return jwt.sign(
      {
        scope: payload.scope,
        accountId: payload.accountId,
        tenantId: payload.tenantId,
        nonce: payload.nonce,
        via: payload.via,
      },
      this.config.jwtRefreshSecret,
      { expiresIn: MFA_CHALLENGE_TTL_S },
    );
  }

  verifyMfaChallenge(token: string): MfaChallengePayload {
    const d = jwt.verify(token, this.config.jwtRefreshSecret, {
      algorithms: ['HS256'],
    }) as jwt.JwtPayload;
    if (d.scope !== 'mfa_pending') throw new Error('Not an MFA challenge token');
    const via = d.via === 'federation' ? 'federation' : 'password';
    return {
      scope: 'mfa_pending',
      accountId: String(d.accountId),
      tenantId: String(d.tenantId),
      nonce: String(d.nonce),
      via,
    };
  }
}
