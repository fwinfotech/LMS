import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  Ip,
  Post,
  UseFilters,
  UseGuards,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { type AttemptCounter, hashCredential, type SessionStore, verifyCredential } from '@repo/auth';
import type { Pool } from '@repo/novaflow-database';
import { ConflictError, envelope, RateLimitedError, UnauthorizedError, ValidationFailedError } from '@repo/novaflow-shared-kernel';

import { WorkspaceAccountLinker } from '../identity/workspace-account-linker';
import type { AuditPort } from '../shared/audit-port';
import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { requirePrincipal, WorkspaceOptionalPrincipalGuard } from '../shared/workspace-principal.guard';
import { AUDIT_PORT, NOVAFLOW_POOL, WORKSPACE_ATTEMPTS, WORKSPACE_SESSIONS } from '../workspace.tokens';

/** How long an issued session is valid (FR-004). */
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** The workspace-less (global) context audited for credential events. */
const GLOBAL_WS = '00000000-0000-0000-0000-000000000000';

interface AccountRow {
  id: string;
  email: string;
  credential_digest: string | null;
}

const bearerFrom = (auth: string | undefined): string | undefined =>
  typeof auth === 'string' ? (/^Bearer\s+(.+)$/i.exec(auth.trim())?.[1] ?? undefined) : undefined;

/**
 * Real auth routes (US1, FR-001–FR-005), ported from `routes-auth.ts`. Register/login/logout/refresh + me
 * on a SOFT optional-principal guard (register/login/refresh serve anonymous callers; logout/me enforce a
 * principal in-handler). Login failure is UNIFORM — wrong secret and unknown email return the SAME error
 * (FR-003); repeated failures trip a durable rate limit (FR-008); every event is audited (FR-029). Bad
 * input is a typed VALIDATION_FAILED, never a 500.
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspaceOptionalPrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class AuthController {
  constructor(
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
    @Inject(WORKSPACE_SESSIONS) private readonly sessions: SessionStore,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(WORKSPACE_ATTEMPTS) private readonly attempts: AttemptCounter,
    @Inject(WorkspaceAccountLinker) private readonly linker: WorkspaceAccountLinker,
  ) {}

  private clientIp(xff: string | undefined, ip: string): string {
    if (typeof xff === 'string' && xff.length > 0) return xff.split(',')[0]!.trim();
    return ip ?? 'unknown';
  }

  private async findAccount(email: string): Promise<AccountRow | null> {
    const { rows } = await this.pool.query<AccountRow>(
      `SELECT id, email, credential_digest FROM accounts WHERE lower(email) = lower($1) AND deleted IS NULL`,
      [email],
    );
    return rows[0] ?? null;
  }

  @Post('v1/auth/register')
  @HttpCode(201)
  async register(@Body() body: { email?: string; secret?: string; displayName?: string }) {
    const email = body?.email;
    const secret = body?.secret;
    if (typeof email !== 'string' || email.length < 3 || email.length > 320) {
      throw new ValidationFailedError('A valid email is required', { field: 'email' });
    }
    if (typeof secret !== 'string' || secret.length < 8 || secret.length > 1024) {
      throw new ValidationFailedError('A secret of 8–1024 characters is required', { field: 'secret' });
    }
    if (await this.findAccount(email)) throw new ConflictError('An account with that email already exists');
    const digest = await hashCredential(secret);
    const { rows } = await this.pool.query<{ id: string; email: string }>(
      `INSERT INTO accounts (email, display_name, credential_digest, credential_updated)
       VALUES ($1, $2, $3, now()) RETURNING id, email`,
      [email, body.displayName ?? '', digest],
    );
    const account = rows[0]!;
    // 092: ensure a same-tenant canonical LMS account + link (best-effort; no workspace → bootstrap tenant).
    await this.linker.link({ email: account.email, accountId: account.id });
    return envelope({ accountId: account.id, email: account.email });
  }

  @Post('v1/auth/login')
  @HttpCode(200)
  async login(@Body() body: { email?: string; secret?: string }, @Ip() ip: string, @Headers('x-forwarded-for') xff?: string) {
    const email = body?.email;
    const secret = body?.secret;
    // Match the Fastify login schema (email 3–320, secret 8–1024) so a malformed credential is a typed 422,
    // not a 401 from the credential check — without leaking whether the account exists.
    if (typeof email !== 'string' || email.length < 3 || email.length > 320) {
      throw new ValidationFailedError('A valid email is required', { field: 'email' });
    }
    if (typeof secret !== 'string' || secret.length < 8 || secret.length > 1024) {
      throw new ValidationFailedError('A secret of 8–1024 characters is required', { field: 'secret' });
    }
    const clientIp = this.clientIp(xff, ip);
    const subject = `login:${email.toLowerCase()}|${clientIp}`;
    if ((await this.attempts.peek(subject)).limited) {
      throw new RateLimitedError('Too many sign-in attempts; try again later');
    }
    const account = await this.findAccount(email);
    // verifyCredential spends a hash even when the account is unknown → uniform timing (FR-003).
    const ok = await verifyCredential(secret, account?.credential_digest ?? null);
    if (!account || !ok) {
      await this.attempts.record(subject);
      await this.audit.append(this.pool, {
        workspaceId: GLOBAL_WS,
        actorId: account?.id ?? null,
        action: 'auth.login.failure',
        target: email.toLowerCase(),
        payload: { ip: clientIp },
      });
      throw new UnauthorizedError('Invalid email or secret'); // UNIFORM — never reveal which (FR-003)
    }
    await this.attempts.reset(subject);
    const { token, session } = await this.sessions.issue(account.id, SESSION_TTL_MS);
    await this.audit.append(this.pool, {
      workspaceId: GLOBAL_WS,
      actorId: account.id,
      action: 'auth.login.success',
      target: account.id,
      payload: { ip: clientIp, sessionId: session.id },
    });
    return envelope({ token, accountId: account.id, email: account.email, expires: session.expires });
  }

  @Post('v1/auth/logout')
  @HttpCode(200)
  async logout(
    @CurrentPrincipal() maybe: Principal | undefined,
    @Body() body: { token?: string },
    @Headers('authorization') auth?: string,
  ) {
    const p = requirePrincipal(maybe);
    const token = body?.token ?? bearerFrom(auth);
    if (token) await this.sessions.revoke(token);
    await this.audit.append(this.pool, {
      workspaceId: p.workspaceId,
      actorId: p.accountId,
      action: 'auth.logout',
      target: p.accountId,
    });
    return envelope({ ok: true });
  }

  @Post('v1/auth/refresh')
  @HttpCode(200)
  async refresh(@Body() body: { token?: string }, @Headers('authorization') auth?: string) {
    const presented = body?.token ?? bearerFrom(auth);
    if (!presented) throw new UnauthorizedError('No session to refresh');
    const current = await this.sessions.verify(presented);
    if (!current) throw new UnauthorizedError('Session is not valid');
    const { token, session } = await this.sessions.issue(current.accountId, SESSION_TTL_MS);
    await this.sessions.revokeById(current.id);
    await this.audit.append(this.pool, {
      workspaceId: GLOBAL_WS,
      actorId: current.accountId,
      action: 'auth.refresh',
      target: current.accountId,
      payload: { rotatedFrom: current.id, to: session.id },
    });
    return envelope({ token, accountId: current.accountId, expires: session.expires });
  }

  @Get('v1/auth/me')
  async me(@CurrentPrincipal() maybe: Principal | undefined) {
    const p = requirePrincipal(maybe);
    const { rows } = await this.pool.query<{ email: string; display_name: string }>(
      `SELECT email, display_name FROM accounts WHERE id = $1`,
      [p.accountId],
    );
    const account = rows[0];
    return envelope({
      accountId: p.accountId,
      workspaceId: p.workspaceId,
      role: p.role,
      email: account?.email ?? null,
      displayName: account?.display_name ?? null,
      kind: p.kind ?? 'session',
    });
  }
}
