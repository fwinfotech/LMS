import type { Account } from './account';

export interface AccountRepository {
  create(account: Account): Promise<void>;
  save(account: Account): Promise<void>;
  findById(tenantId: string, id: string): Promise<Account | null>;
  findByEmail(tenantId: string, email: string): Promise<Account | null>;
}

export interface SessionRow {
  id: string;
  tenantId: string;
  accountId: string;
  familyId: string;
  currentJti: string;
  device: string | null;
  ip: string | null;
  lastActiveAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
}

export interface SessionRepository {
  create(row: Omit<SessionRow, 'lastActiveAt' | 'revokedAt'>): Promise<void>;
  findById(id: string): Promise<SessionRow | null>;
  rotate(id: string, newJti: string, now: Date): Promise<void>;
  revoke(tenantId: string, accountId: string, id: string, now: Date): Promise<boolean>;
  revokeFamily(familyId: string, now: Date): Promise<void>;
  revokeAllForAccount(accountId: string, now: Date): Promise<void>;
  listActive(tenantId: string, accountId: string): Promise<SessionRow[]>;
}

export interface ChallengeRepository {
  create(c: {
    id: string;
    tenantId: string;
    accountId: string;
    type: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<void>;
  findValid(
    tokenHash: string,
    type: string,
    now: Date,
  ): Promise<{ id: string; accountId: string; tenantId: string } | null>;
  markUsed(id: string, now: Date): Promise<void>;
}

export interface PasswordHasher {
  hash(plain: string): Promise<string>;
  verify(hash: string, plain: string): Promise<boolean>;
}

export interface AccessClaims {
  sub: string;
  tenantId: string;
  role: string;
}

export interface RefreshPayload {
  sessionId: string;
  familyId: string;
  jti: string;
  tenantId: string;
}

/**
 * A short-lived, single-purpose token that proves the FIRST factor passed but the session is withheld
 * pending a second factor (040 MFA step-up). Bound to the account + a per-challenge nonce, scoped so it can
 * NEVER be used as an access/refresh token. Carries `via` so the verify step records how the first factor
 * was proven (password vs federation).
 */
export interface MfaChallengePayload {
  scope: 'mfa_pending';
  accountId: string;
  tenantId: string;
  nonce: string;
  via: 'password' | 'federation';
}

export interface TokenService {
  signAccess(claims: AccessClaims): string;
  signRefresh(payload: RefreshPayload): string;
  verifyAccess(token: string): AccessClaims;
  verifyRefresh(token: string): RefreshPayload;
  /** Sign a short-lived MFA step-up challenge token (a few minutes). */
  signMfaChallenge(payload: MfaChallengePayload): string;
  /** Verify + decode an MFA step-up challenge token; throws on a wrong/expired/wrong-scope token. */
  verifyMfaChallenge(token: string): MfaChallengePayload;
}

/** Default-allow until billing (029) supplies the real check (FR-015). */
export interface EntitlementPort {
  isAllowed(tenantId: string, accountId: string, resource: string): Promise<boolean>;
}
