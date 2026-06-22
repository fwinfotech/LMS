import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import type { Pool } from '@repo/novaflow-database';
import { type Clock, systemClock } from '@repo/novaflow-shared-kernel';

/**
 * Opaque session tokens (constitution: durable state is durable). The plaintext token is shown to
 * the client exactly once at issuance; the server stores only its SHA-256 digest. Verification is a
 * digest lookup followed by a constant-time compare, then expiry/revocation checks. There is no
 * decodable claim in the token, so a header/body value can never forge a principal.
 */
export interface SessionRecord {
  id: string;
  accountId: string;
  expires: string;
  revoked: boolean;
  created: string;
  lastSeen: string;
}

export interface IssuedSession {
  /** The opaque secret to hand to the client. Never persisted in plaintext. */
  token: string;
  session: SessionRecord;
}

/** Port: a durable session store. */
export interface SessionStore {
  issue(accountId: string, ttlMs: number): Promise<IssuedSession>;
  /** Verify a presented token. Returns the live session, or null if unknown/expired/revoked. */
  verify(token: string): Promise<SessionRecord | null>;
  revoke(token: string): Promise<void>;
  revokeById(id: string): Promise<void>;
}

const TOKEN_BYTES = 32;

export function mintToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

export function digestToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Constant-time digest comparison (both hex strings of equal length). */
function digestEquals(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

interface SessionRow {
  id: string;
  account_id: string;
  token_digest: string;
  expires: Date | string;
  revoked: boolean;
  created: Date | string;
  last_seen: Date | string;
}

const iso = (v: Date | string): string => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

const toRecord = (r: SessionRow): SessionRecord => ({
  id: r.id,
  accountId: r.account_id,
  expires: iso(r.expires),
  revoked: r.revoked,
  created: iso(r.created),
  lastSeen: iso(r.last_seen),
});

/** Postgres-backed session store. */
export class PgSessionStore implements SessionStore {
  constructor(
    private readonly pool: Pool,
    private readonly clock: Clock = systemClock,
  ) {}

  async issue(accountId: string, ttlMs: number): Promise<IssuedSession> {
    const token = mintToken();
    const tokenDigest = digestToken(token);
    const now = this.clock.now();
    const expires = new Date(now.getTime() + ttlMs);
    const { rows } = await this.pool.query<SessionRow>(
      `INSERT INTO sessions (account_id, token_digest, expires, created, last_seen)
       VALUES ($1, $2, $3, $4, $4)
       RETURNING id, account_id, token_digest, expires, revoked, created, last_seen`,
      [accountId, tokenDigest, expires.toISOString(), now.toISOString()],
    );
    return { token, session: toRecord(rows[0]!) };
  }

  async verify(token: string): Promise<SessionRecord | null> {
    if (!token) return null;
    const tokenDigest = digestToken(token);
    const { rows } = await this.pool.query<SessionRow>(
      `SELECT id, account_id, token_digest, expires, revoked, created, last_seen
       FROM sessions WHERE token_digest = $1`,
      [tokenDigest],
    );
    const row = rows[0];
    if (!row) return null;
    // Constant-time confirm the digest matches (defense in depth against index-collision shenanigans).
    if (!digestEquals(row.token_digest, tokenDigest)) return null;
    if (row.revoked) return null;
    const now = this.clock.now();
    if (new Date(iso(row.expires)).getTime() <= now.getTime()) return null;
    // Touch last_seen (best-effort; not on the critical correctness path).
    await this.pool.query(`UPDATE sessions SET last_seen = $2 WHERE id = $1`, [
      row.id,
      now.toISOString(),
    ]);
    return toRecord({ ...row, last_seen: now });
  }

  async revoke(token: string): Promise<void> {
    await this.pool.query(`UPDATE sessions SET revoked = true WHERE token_digest = $1`, [
      digestToken(token),
    ]);
  }

  async revokeById(id: string): Promise<void> {
    await this.pool.query(`UPDATE sessions SET revoked = true WHERE id = $1`, [id]);
  }
}
