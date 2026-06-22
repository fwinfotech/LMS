import type { AuditService } from '@repo/audit';
import {
  type AttemptCounter,
  hashCredential,
  type SessionStore,
  verifyCredential,
} from '@repo/auth';
import type { Pool } from '@repo/novaflow-database';
import {
  ConflictError,
  envelope,
  RateLimitedError,
  UnauthorizedError,
} from '@repo/novaflow-shared-kernel';
import type { FastifyInstance } from 'fastify';

import { requirePrincipal } from './guards';

/** How long an issued session is valid (FR-004). */
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface AuthRoutesDeps {
  pool: Pool;
  sessions: SessionStore;
  audit: AuditService;
  attempts: AttemptCounter;
}

interface AccountRow {
  id: string;
  email: string;
  credential_digest: string | null;
}

const emailSchema = { type: 'string', minLength: 3, maxLength: 320 } as const;
const secretSchema = { type: 'string', minLength: 8, maxLength: 1024 } as const;

const clientIp = (req: { ip?: string; headers: Record<string, unknown> }): string => {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) return fwd.split(',')[0]!.trim();
  return req.ip ?? 'unknown';
};

/**
 * Real auth routes (US1, FR-001–FR-005). Register/login/logout/refresh + `me`. Login failure is
 * UNIFORM — a wrong secret and an unknown email return the SAME error and never reveal which (FR-003).
 * Repeated failures trip a durable rate limit (FR-008). Every event is audited (FR-029). Bad input is
 * rejected by JSON-schema → VALIDATION_FAILED (never a 500).
 */
export function registerAuthRoutes(app: FastifyInstance, deps: AuthRoutesDeps): void {
  const { pool, sessions, audit, attempts } = deps;

  const findAccount = async (email: string): Promise<AccountRow | null> => {
    const { rows } = await pool.query<AccountRow>(
      `SELECT id, email, credential_digest FROM accounts WHERE lower(email) = lower($1) AND deleted IS NULL`,
      [email],
    );
    return rows[0] ?? null;
  };

  // --- register ---
  app.post(
    '/v1/auth/register',
    {
      schema: {
        body: {
          type: 'object',
          required: ['email', 'secret'],
          additionalProperties: false,
          properties: { email: emailSchema, secret: secretSchema, displayName: { type: 'string' } },
        },
      },
    },
    async (req, reply) => {
      const body = req.body as { email: string; secret: string; displayName?: string };
      const existing = await findAccount(body.email);
      if (existing) {
        throw new ConflictError('An account with that email already exists');
      }
      const digest = await hashCredential(body.secret);
      const { rows } = await pool.query<{ id: string; email: string }>(
        `INSERT INTO accounts (email, display_name, credential_digest, credential_updated)
         VALUES ($1, $2, $3, now()) RETURNING id, email`,
        [body.email, body.displayName ?? '', digest],
      );
      const account = rows[0]!;
      reply.code(201);
      return envelope({ accountId: account.id, email: account.email });
    },
  );

  // --- login ---
  app.post(
    '/v1/auth/login',
    {
      schema: {
        body: {
          type: 'object',
          required: ['email', 'secret'],
          additionalProperties: false,
          properties: { email: emailSchema, secret: secretSchema },
        },
      },
    },
    async (req) => {
      const body = req.body as { email: string; secret: string };
      const ip = clientIp(req);
      const subject = `login:${body.email.toLowerCase()}|${ip}`;

      if ((await attempts.peek(subject)).limited) {
        throw new RateLimitedError('Too many sign-in attempts; try again later');
      }

      const account = await findAccount(body.email);
      // verifyCredential spends a hash even when the account is unknown → uniform timing (FR-003).
      const ok = await verifyCredential(body.secret, account?.credential_digest ?? null);
      if (!account || !ok) {
        await attempts.record(subject);
        // Audit the failure against the workspace-less context (global) for visibility (FR-029).
        await audit.append({
          workspaceId: '00000000-0000-0000-0000-000000000000',
          actorId: account?.id ?? null,
          action: 'auth.login.failure',
          target: body.email.toLowerCase(),
          payload: { ip },
        });
        // UNIFORM error — never reveal unknown-email vs wrong-secret.
        throw new UnauthorizedError('Invalid email or secret');
      }

      await attempts.reset(subject);
      const { token, session } = await sessions.issue(account.id, SESSION_TTL_MS);
      await audit.append({
        workspaceId: '00000000-0000-0000-0000-000000000000',
        actorId: account.id,
        action: 'auth.login.success',
        target: account.id,
        payload: { ip, sessionId: session.id },
      });
      return envelope({
        token,
        accountId: account.id,
        email: account.email,
        expires: session.expires,
      });
    },
  );

  // --- logout ---
  app.post(
    '/v1/auth/logout',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          properties: { token: { type: 'string' } },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      const auth = req.headers['authorization'];
      const bearer =
        typeof auth === 'string' ? /^Bearer\s+(.+)$/i.exec(auth.trim())?.[1] : undefined;
      const body = (req.body ?? {}) as { token?: string };
      const token = body.token ?? bearer;
      if (token) await sessions.revoke(token);
      await audit.append({
        workspaceId: p.workspaceId,
        actorId: p.accountId,
        action: 'auth.logout',
        target: p.accountId,
      });
      return envelope({ ok: true });
    },
  );

  // --- refresh: issue a fresh session, revoke the presented one (rotation) ---
  app.post(
    '/v1/auth/refresh',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          properties: { token: { type: 'string' } },
        },
      },
    },
    async (req) => {
      const auth = req.headers['authorization'];
      const bearer =
        typeof auth === 'string' ? /^Bearer\s+(.+)$/i.exec(auth.trim())?.[1] : undefined;
      const body = (req.body ?? {}) as { token?: string };
      const presented = body.token ?? bearer;
      if (!presented) throw new UnauthorizedError('No session to refresh');
      const current = await sessions.verify(presented);
      if (!current) throw new UnauthorizedError('Session is not valid');
      const { token, session } = await sessions.issue(current.accountId, SESSION_TTL_MS);
      await sessions.revokeById(current.id);
      await audit.append({
        workspaceId: '00000000-0000-0000-0000-000000000000',
        actorId: current.accountId,
        action: 'auth.refresh',
        target: current.accountId,
        payload: { rotatedFrom: current.id, to: session.id },
      });
      return envelope({ token, accountId: current.accountId, expires: session.expires });
    },
  );

  // --- me: who am I, in the active workspace ---
  app.get('/v1/auth/me', async (req) => {
    const p = requirePrincipal(req);
    const { rows } = await pool.query<{ email: string; display_name: string }>(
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
  });
}
