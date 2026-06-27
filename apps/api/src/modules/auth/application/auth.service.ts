import { createHash, randomBytes } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import {
  ACCOUNT_REPOSITORY,
  CHALLENGE_REPOSITORY,
  PASSWORD_HASHER,
  SESSION_REPOSITORY,
  TOKEN_SERVICE,
} from '../auth.tokens';
import { Account } from '../domain/account';
import { assertPasswordStrength, EmailAddress } from '../domain/email';
import {
  AccountNotFoundError,
  EmailTakenError,
  ForbiddenActionError,
  InvalidCredentialsError,
  InvalidTokenError,
} from '../domain/errors';
import type {
  AccountRepository,
  ChallengeRepository,
  PasswordHasher,
  SessionRepository,
  TokenService,
} from '../domain/ports';
import { atLeast, type RoleName } from '../domain/role';
import type { LoginResult, RegisterResult, SessionView, TokenPair } from './dto';
import { PolicyService, type Principal } from './policy.service';

const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
const RESET_TTL_MS = 60 * 60 * 1000;

const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

/** Auth use cases (Art. V/III). No HTTP/SQL/Redis here — all via ports. */
@Injectable()
export class AuthService {
  constructor(
    @Inject(ACCOUNT_REPOSITORY) private readonly accounts: AccountRepository,
    @Inject(SESSION_REPOSITORY) private readonly sessions: SessionRepository,
    @Inject(CHALLENGE_REPOSITORY) private readonly challenges: ChallengeRepository,
    @Inject(PASSWORD_HASHER) private readonly hasher: PasswordHasher,
    @Inject(TOKEN_SERVICE) private readonly tokens: TokenService,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
    private readonly policy: PolicyService,
  ) {}

  /** Cached throwaway hash used to equalize login timing for non-existent accounts (anti-enumeration). */
  private dummyHash: string | null = null;

  /**
   * 040: the org sign-in policy + MFA step-up gate, registered at startup by the federation module (no
   * dependency cycle — auth must not import federation). When present, the password path consults it AFTER
   * credentials verify: `enforcePasswordLogin` refuses the password path for an SSO-required org (FR-011),
   * and `stepUp` decides whether a second factor is required before a session is granted (FR-009/012). A
   * `challenge` outcome means NO session is issued — the caller returns the challenge to the client instead.
   */
  private signInGate: {
    enforcePasswordLogin(tenantId: string, accountId: string): Promise<void>;
    stepUp(
      tenantId: string,
      accountId: string,
      via: 'password' | 'federation',
    ): Promise<{ kind: 'session' } | { kind: 'challenge'; challengeToken: string }>;
  } | null = null;

  setSignInGate(gate: {
    enforcePasswordLogin(tenantId: string, accountId: string): Promise<void>;
    stepUp(
      tenantId: string,
      accountId: string,
      via: 'password' | 'federation',
    ): Promise<{ kind: 'session' } | { kind: 'challenge'; challengeToken: string }>;
  }): void {
    this.signInGate = gate;
  }

  /**
   * 088 (identity unification): an optional post-sign-in hook registered at startup by the identity module
   * (no dependency cycle — auth must NOT import identity; identity imports auth and registers here, exactly
   * like `signInGate`). Invoked after a session is granted to auto-link the account to any same-email,
   * same-tenant product accounts (NovaFlow/VideoMeet). It runs on real sign-ins only (password login + the
   * `issueSessionForAccount` path used by MFA/SSO/federation), NOT on token refresh.
   */
  private postLoginHook: ((principal: Principal) => Promise<unknown>) | null = null;

  setPostLoginHook(hook: (principal: Principal) => Promise<unknown>): void {
    this.postLoginHook = hook;
  }

  /** Run the post-login hook if registered. NON-BLOCKING: a hook failure is swallowed so auto-linking can
   * never block authentication (a sign-in must succeed even if linking the product accounts fails). */
  private async runPostLogin(principal: Principal): Promise<void> {
    if (!this.postLoginHook) return;
    try {
      await this.postLoginHook(principal);
    } catch {
      /* best-effort: auto-link must never block sign-in */
    }
  }

  async register(tenantId: string, email: string, password: string): Promise<RegisterResult> {
    const emailVo = EmailAddress.create(email);
    assertPasswordStrength(password);
    if (await this.accounts.findByEmail(tenantId, emailVo.value)) throw new EmailTakenError();
    const now = this.clock.now();
    const account = Account.register({
      id: this.ids.uuid(),
      tenantId,
      email: emailVo.value,
      passwordHash: await this.hasher.hash(password),
      occurredAt: now,
    });
    await this.accounts.create(account);
    const verificationToken = await this.createChallenge(
      tenantId,
      account.snapshot().id,
      'email_verify',
      now,
      VERIFY_TTL_MS,
    );
    await this.audit.record({
      action: 'auth.registered',
      tenantId,
      actorId: account.snapshot().id,
      occurredAt: now,
    });
    return { accountId: account.snapshot().id, verificationToken };
  }

  /**
   * 090 (identity unification): find-or-create a passwordless LMS account for an external identity that a
   * product provisioning flow vouched for (conferencing/workspace SCIM/SSO/invite). Idempotent +
   * tenant-scoped — exactly one account per (tenant, email). The new account is created email-VERIFIED (the
   * product flow already proved control of the address) with a random, un-guessable password hash so it can
   * NEVER be password-logged-in; it authenticates only via the LMS token issued through the linked product
   * or SSO. Returns the existing-or-new LMS account id.
   */
  async provisionAccount(tenantId: string, email: string): Promise<string> {
    const emailVo = EmailAddress.create(email);
    const existing = await this.accounts.findByEmail(tenantId, emailVo.value);
    if (existing) return existing.snapshot().id;
    const now = this.clock.now();
    const account = Account.register({
      id: this.ids.uuid(),
      tenantId,
      email: emailVo.value,
      passwordHash: await this.hasher.hash(randomBytes(32).toString('base64url')),
      occurredAt: now,
    });
    account.verifyEmail(now); // trusted provisioning source — no separate verification round-trip
    await this.accounts.create(account);
    await this.audit.record({
      action: 'auth.account_provisioned',
      tenantId,
      actorId: account.snapshot().id,
      occurredAt: now,
    });
    return account.snapshot().id;
  }

  async verifyEmail(token: string): Promise<void> {
    const now = this.clock.now();
    const challenge = await this.challenges.findValid(sha256(token), 'email_verify', now);
    if (!challenge) throw new InvalidTokenError();
    await this.challenges.markUsed(challenge.id, now);
    const account = await this.accounts.findById(challenge.tenantId, challenge.accountId);
    if (!account) throw new AccountNotFoundError();
    account.verifyEmail(now);
    await this.accounts.save(account);
  }

  async login(
    tenantId: string,
    email: string,
    password: string,
    device: string | null,
    ip: string | null,
  ): Promise<LoginResult> {
    const now = this.clock.now();
    const account = await this.accounts.findByEmail(tenantId, EmailAddress.create(email).value);
    if (!account) {
      // Spend the same argon2 work as a real verify so a missing account can't be told apart from a
      // wrong password by response time (user-enumeration via timing).
      await this.equalizeTiming(password);
      throw new InvalidCredentialsError();
    }
    account.assertNotLocked(now);
    const ok = await this.hasher.verify(account.passwordHash, password);
    if (!ok) {
      account.recordFailedLogin(now);
      await this.accounts.save(account);
      await this.audit.record({
        action: 'auth.login_failed',
        tenantId,
        actorId: account.snapshot().id,
        occurredAt: now,
      });
      throw new InvalidCredentialsError();
    }
    account.assertActive();
    // 040: an SSO-required org refuses the platform-password path at this authentication boundary and
    // directs the member to its provider (FR-011). Consulted only when the federation module registered it.
    if (this.signInGate)
      await this.signInGate.enforcePasswordLogin(tenantId, account.snapshot().id);
    // The password is a valid FIRST factor; clear the lockout state now. The step-up gate then decides
    // whether a second factor is required before a session is granted (040 FR-009/012).
    account.recordSuccessfulLogin();
    await this.accounts.save(account);
    if (this.signInGate) {
      const decision = await this.signInGate.stepUp(tenantId, account.snapshot().id, 'password');
      if (decision.kind === 'challenge') {
        await this.audit.record({
          action: 'auth.mfa_challenge_issued',
          tenantId,
          actorId: account.snapshot().id,
          occurredAt: now,
        });
        // Withhold the session — the client must complete step-up at POST /v1/auth/mfa/verify.
        return { mfaRequired: true, challengeToken: decision.challengeToken };
      }
    }
    const sessionId = this.ids.uuid();
    const familyId = this.ids.uuid();
    const jti = this.ids.uuid();
    await this.sessions.create({
      id: sessionId,
      tenantId,
      accountId: account.snapshot().id,
      familyId,
      currentJti: jti,
      device,
      ip,
      expiresAt: new Date(now.getTime() + REFRESH_TTL_MS),
    });
    await this.audit.record({
      action: 'auth.login',
      tenantId,
      actorId: account.snapshot().id,
      occurredAt: now,
    });
    await this.runPostLogin({ accountId: account.snapshot().id, tenantId, role: account.snapshot().role });
    return this.issueTokens(account, sessionId, familyId, jti);
  }

  async refresh(refreshToken: string): Promise<TokenPair> {
    const now = this.clock.now();
    let payload;
    try {
      payload = this.tokens.verifyRefresh(refreshToken);
    } catch {
      throw new InvalidTokenError();
    }
    const session = await this.sessions.findById(payload.sessionId);
    if (!session || session.tenantId !== payload.tenantId) throw new InvalidTokenError();
    if (session.revokedAt !== null || session.expiresAt <= now) {
      await this.sessions.revokeFamily(session.familyId, now);
      throw new InvalidTokenError('Session is no longer valid');
    }
    if (payload.jti !== session.currentJti) {
      // A rotated-away (old) refresh token was replayed — kill the whole family (reuse-detection).
      await this.sessions.revokeFamily(session.familyId, now);
      await this.audit.record({
        action: 'auth.refresh_reuse_detected',
        tenantId: session.tenantId,
        actorId: session.accountId,
        occurredAt: now,
      });
      throw new InvalidTokenError('Token reuse detected');
    }
    const newJti = this.ids.uuid();
    await this.sessions.rotate(session.id, newJti, now);
    const account = await this.accounts.findById(session.tenantId, session.accountId);
    if (!account) throw new InvalidTokenError();
    return this.issueTokens(account, session.id, session.familyId, newJti);
  }

  async logout(refreshToken: string): Promise<void> {
    const now = this.clock.now();
    try {
      const payload = this.tokens.verifyRefresh(refreshToken);
      const session = await this.sessions.findById(payload.sessionId);
      if (session) await this.sessions.revoke(session.tenantId, session.accountId, session.id, now);
    } catch {
      // logout is best-effort; an invalid token is already "logged out"
    }
  }

  async listSessions(actor: Principal, currentSessionId: string | null): Promise<SessionView[]> {
    const rows = await this.sessions.listActive(actor.tenantId, actor.accountId);
    return rows.map((r) => ({
      id: r.id,
      device: r.device,
      ip: r.ip,
      lastActiveAt: r.lastActiveAt.toISOString(),
      current: r.id === currentSessionId,
    }));
  }

  async revokeSession(actor: Principal, sessionId: string): Promise<void> {
    const now = this.clock.now();
    const removed = await this.sessions.revoke(actor.tenantId, actor.accountId, sessionId, now);
    if (!removed) throw new AccountNotFoundError();
    await this.audit.record({
      action: 'auth.session_revoked',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resourceId: sessionId,
      occurredAt: now,
    });
  }

  async revokeAllSessions(actor: Principal): Promise<void> {
    const now = this.clock.now();
    await this.sessions.revokeAllForAccount(actor.accountId, now);
    await this.audit.record({
      action: 'auth.signout_everywhere',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      occurredAt: now,
    });
  }

  /** Always succeeds to avoid account enumeration; returns the token only when an account exists. */
  async forgotPassword(tenantId: string, email: string): Promise<{ resetToken: string | null }> {
    const now = this.clock.now();
    const account = await this.accounts.findByEmail(tenantId, EmailAddress.create(email).value);
    if (!account) return { resetToken: null };
    const resetToken = await this.createChallenge(
      tenantId,
      account.snapshot().id,
      'password_reset',
      now,
      RESET_TTL_MS,
    );
    return { resetToken };
  }

  async resetPassword(token: string, newPassword: string): Promise<void> {
    assertPasswordStrength(newPassword);
    const now = this.clock.now();
    const challenge = await this.challenges.findValid(sha256(token), 'password_reset', now);
    if (!challenge) throw new InvalidTokenError();
    await this.challenges.markUsed(challenge.id, now);
    const account = await this.accounts.findById(challenge.tenantId, challenge.accountId);
    if (!account) throw new AccountNotFoundError();
    account.changePassword(await this.hasher.hash(newPassword), now);
    await this.accounts.save(account);
    await this.sessions.revokeAllForAccount(account.snapshot().id, now); // FR-007
    await this.audit.record({
      action: 'auth.password_reset',
      tenantId: challenge.tenantId,
      actorId: account.snapshot().id,
      occurredAt: now,
    });
  }

  async assignRole(actor: Principal, targetAccountId: string, role: RoleName): Promise<void> {
    const now = this.clock.now();
    const target = await this.accounts.findById(actor.tenantId, targetAccountId);
    if (!target) throw new AccountNotFoundError();
    // The actor must outrank both the new role AND the target's current role (no demoting a senior).
    if (
      !this.policy.canManageRole(actor, target.tenantId, role) ||
      !atLeast(actor.role, target.role)
    ) {
      throw new ForbiddenActionError();
    }
    target.assignRole(role, now);
    await this.accounts.save(target);
    await this.sessions.revokeAllForAccount(targetAccountId, now); // FR-013/014
    await this.audit.record({
      action: 'auth.role_changed',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'account',
      resourceId: targetAccountId,
      metadata: { role },
      occurredAt: now,
    });
  }

  /** Create an already-verified, active member account from an accepted invitation (010). */
  async createInvitedAccount(
    tenantId: string,
    email: string,
    password: string,
    role: RoleName,
  ): Promise<string> {
    const emailVo = EmailAddress.create(email);
    assertPasswordStrength(password);
    if (await this.accounts.findByEmail(tenantId, emailVo.value)) throw new EmailTakenError();
    const now = this.clock.now();
    const account = Account.register({
      id: this.ids.uuid(),
      tenantId,
      email: emailVo.value,
      passwordHash: await this.hasher.hash(password),
      role,
      occurredAt: now,
    });
    account.verifyEmail(now); // an accepted invitation proves control of the address
    await this.accounts.create(account);
    return account.snapshot().id;
  }

  /**
   * Just-in-time create an already-verified, active member account for a federated sign-in (040 FR-005).
   * The federated provider asserts a verified email, so the account is created verified with no usable
   * password (passwordHash empty — the local password path is closed for it until the member sets one).
   * Default role is the org's least-privileged learner. Returns the new account id.
   */
  async createFederatedAccount(
    tenantId: string,
    email: string,
    role: RoleName = 'learner',
  ): Promise<string> {
    const emailVo = EmailAddress.create(email);
    const existing = await this.accounts.findByEmail(tenantId, emailVo.value);
    if (existing) return existing.snapshot().id; // idempotent: link path reaches the same account
    const now = this.clock.now();
    const account = Account.register({
      id: this.ids.uuid(),
      tenantId,
      email: emailVo.value,
      passwordHash: '', // no local password — federated identity is the sign-in method
      role,
      occurredAt: now,
    });
    account.verifyEmail(now); // the provider asserted control of the address
    await this.accounts.create(account);
    await this.audit.record({
      action: 'auth.federated_account_created',
      tenantId,
      actorId: account.snapshot().id,
      occurredAt: now,
    });
    return account.snapshot().id;
  }

  /**
   * Issue a platform session for an already-authenticated account (040 — federated/MFA sign-in delegates
   * session issuance here so rotation + reuse-detection stay uniform with the password path). The caller
   * is responsible for having proven the member's identity (validated assertion, proof-of-control, or a
   * passed second factor).
   */
  async issueSessionForAccount(
    tenantId: string,
    accountId: string,
    device: string | null,
    ip: string | null,
    via: string,
  ): Promise<TokenPair> {
    const now = this.clock.now();
    const account = await this.accounts.findById(tenantId, accountId);
    if (!account) throw new AccountNotFoundError();
    const sessionId = this.ids.uuid();
    const familyId = this.ids.uuid();
    const jti = this.ids.uuid();
    await this.sessions.create({
      id: sessionId,
      tenantId,
      accountId,
      familyId,
      currentJti: jti,
      device,
      ip,
      expiresAt: new Date(now.getTime() + REFRESH_TTL_MS),
    });
    await this.audit.record({
      action: 'auth.session_issued',
      tenantId,
      actorId: accountId,
      metadata: { via },
      occurredAt: now,
    });
    await this.runPostLogin({ accountId, tenantId, role: account.snapshot().role });
    return this.issueTokens(account, sessionId, familyId, jti);
  }

  /** Verify an account's password as proof-of-control for federated link confirmation (040 FR-006). */
  async verifyAccountPassword(
    tenantId: string,
    accountId: string,
    password: string,
  ): Promise<boolean> {
    const account = await this.accounts.findById(tenantId, accountId);
    if (!account || account.passwordHash.length === 0) {
      await this.equalizeTiming(password);
      return false;
    }
    return this.hasher.verify(account.passwordHash, password);
  }

  /** Activate or deactivate a member (010 people-management). Deactivation revokes all sessions. */
  async setMemberStatus(actor: Principal, targetAccountId: string, active: boolean): Promise<void> {
    const now = this.clock.now();
    if (!this.policy.canManageMembers(actor, actor.tenantId)) throw new ForbiddenActionError();
    if (actor.accountId === targetAccountId && !active) throw new ForbiddenActionError(); // no self-lockout
    const target = await this.accounts.findById(actor.tenantId, targetAccountId);
    if (!target) throw new AccountNotFoundError();
    if (!atLeast(actor.role, target.role)) throw new ForbiddenActionError(); // cannot suspend a senior
    if (active) target.activate(now);
    else target.deactivate(now);
    await this.accounts.save(target);
    if (!active) await this.sessions.revokeAllForAccount(targetAccountId, now);
    await this.audit.record({
      action: active ? 'member.activated' : 'member.deactivated',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'account',
      resourceId: targetAccountId,
      occurredAt: now,
    });
  }

  private async equalizeTiming(password: string): Promise<void> {
    this.dummyHash ??= await this.hasher.hash('timing-equalizer-not-a-credential');
    await this.hasher.verify(this.dummyHash, password);
  }

  private issueTokens(
    account: Account,
    sessionId: string,
    familyId: string,
    jti: string,
  ): TokenPair {
    const accessToken = this.tokens.signAccess({
      sub: account.snapshot().id,
      tenantId: account.tenantId,
      role: account.role,
    });
    const refreshToken = this.tokens.signRefresh({
      sessionId,
      familyId,
      jti,
      tenantId: account.tenantId,
    });
    return { accessToken, refreshToken, sessionId };
  }

  private async createChallenge(
    tenantId: string,
    accountId: string,
    type: 'email_verify' | 'password_reset',
    now: Date,
    ttlMs: number,
  ): Promise<string> {
    const raw = randomBytes(32).toString('base64url');
    await this.challenges.create({
      id: this.ids.uuid(),
      tenantId,
      accountId,
      type,
      tokenHash: sha256(raw),
      expiresAt: new Date(now.getTime() + ttlMs),
    });
    return raw;
  }
}
