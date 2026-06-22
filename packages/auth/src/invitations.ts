import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import type { Role } from '@repo/permissions';
import { ConflictError, ValidationFailedError } from '@repo/novaflow-shared-kernel';

/**
 * Invitation tokens (US4, FR-023/FR-024). An invite binds a workspace + email + role to a single-use
 * opaque token. The plaintext token is delivered to the invitee once; the server stores only its
 * digest. Accepting consumes it exactly once and only for the bound email (INV-SINGLE-USE-INVITE).
 *
 * These are pure primitives over an `InvitationRecord` (which the route layer persists as an
 * `Invitation` graph node). The single-use guarantee is enforced by `consume`, backed at the route
 * layer by node state + idempotency.
 */
const TOKEN_BYTES = 24;

export type InvitationStatus = 'pending' | 'accepted' | 'revoked';

export interface InvitationRecord {
  workspaceId: string;
  /** Bound recipient email (case-insensitive). */
  email: string;
  role: Role;
  tokenDigest: string;
  status: InvitationStatus;
}

export interface MintedInvitation {
  /** The opaque token to deliver to the invitee. Shown once; never persisted in plaintext. */
  token: string;
  tokenDigest: string;
}

const normEmail = (email: string): string => email.trim().toLowerCase();

export function mintInvitation(): MintedInvitation {
  const token = randomBytes(TOKEN_BYTES).toString('base64url');
  return { token, tokenDigest: digestInviteToken(token) };
}

export function digestInviteToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Verify a presented token against a stored invitation. Returns the record only when the digest
 * matches (constant-time) and the invite is still pending. Returns null otherwise (uniform).
 */
export function verifyInvitation(
  token: string,
  record: InvitationRecord | null | undefined,
): InvitationRecord | null {
  if (!token || !record) return null;
  const presented = Buffer.from(digestInviteToken(token));
  const stored = Buffer.from(record.tokenDigest);
  if (presented.length !== stored.length || !timingSafeEqual(presented, stored)) return null;
  if (record.status !== 'pending') return null;
  return record;
}

/**
 * Consume an invitation for a specific accepting identity. Enforces:
 *  - the token must verify and be pending (single-use),
 *  - the accepting email MUST equal the bound email (email-bound).
 * Throws a typed error (never a 500) on any violation; returns the consumed record on success.
 */
export function consumeInvitation(
  token: string,
  record: InvitationRecord | null | undefined,
  acceptingEmail: string,
): InvitationRecord {
  const verified = verifyInvitation(token, record);
  if (!verified) {
    // Already-accepted/revoked is a CONFLICT; unknown/mismatched token is VALIDATION_FAILED.
    if (record && record.status !== 'pending') {
      throw new ConflictError('Invitation already used', { status: record.status });
    }
    throw new ValidationFailedError('Invalid invitation token');
  }
  if (normEmail(acceptingEmail) !== normEmail(verified.email)) {
    throw new ValidationFailedError('Invitation is bound to a different email');
  }
  return { ...verified, status: 'accepted' };
}
