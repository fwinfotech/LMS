import { Injectable } from '@nestjs/common';
import jwt from 'jsonwebtoken';

import { AppConfigService } from '../../../config/app-config.service';
import type { AccessClaims, RefreshPayload, TokenService } from '../domain/ports';

const ACCESS_TTL_S = 15 * 60;
const REFRESH_TTL_S = 30 * 24 * 60 * 60;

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
    const d = jwt.verify(token, this.config.jwtAccessSecret) as jwt.JwtPayload;
    return { sub: String(d.sub), tenantId: String(d.tenantId), role: String(d.role) };
  }

  verifyRefresh(token: string): RefreshPayload {
    const d = jwt.verify(token, this.config.jwtRefreshSecret) as jwt.JwtPayload;
    return {
      sessionId: String(d.sessionId),
      familyId: String(d.familyId),
      jti: String(d.jti),
      tenantId: String(d.tenantId),
    };
  }
}
