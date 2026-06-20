import { createHmac, timingSafeEqual } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import { AppConfigService } from '../../../config/app-config.service';
import type { LrsCredentialClaims, LrsCredentialPort } from '../domain/ports';

/**
 * Mints + verifies the short-lived xAPI LRS credential issued at package open (052, FR-007). The token
 * binds the bearer to ONE (tenant, learner, session) so xAPI content can post statements only for its own
 * attempt — a forged/edited token fails the HMAC check and is rejected (401), writing nothing (INV-5).
 */
@Injectable()
export class HmacLrsCredentialAdapter implements LrsCredentialPort {
  private readonly secret: string;

  constructor(config: AppConfigService) {
    // Reuse the federation secret-box key material as the HMAC secret (already a managed secret).
    this.secret = config.federationSecretBoxKey;
  }

  issue(claims: LrsCredentialClaims, ttlSeconds: number): string {
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    const body = Buffer.from(JSON.stringify({ ...claims, exp }), 'utf8').toString('base64url');
    const sig = this.sign(body);
    return `${body}.${sig}`;
  }

  verify(token: string, now: Date): LrsCredentialClaims | null {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [body, sig] = parts;
    if (body === undefined || sig === undefined) return null;
    const expected = this.sign(body);
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    let parsed: { tenantId?: string; learnerId?: string; sessionId?: string; exp?: number };
    try {
      parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    } catch {
      return null;
    }
    if (
      typeof parsed.tenantId !== 'string' ||
      typeof parsed.learnerId !== 'string' ||
      typeof parsed.sessionId !== 'string' ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }
    if (parsed.exp * 1000 <= now.getTime()) return null;
    return {
      tenantId: parsed.tenantId,
      learnerId: parsed.learnerId,
      sessionId: parsed.sessionId,
    };
  }

  private sign(body: string): string {
    return createHmac('sha256', this.secret).update(body).digest('base64url');
  }
}
