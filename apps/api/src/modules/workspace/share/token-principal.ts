import type { Pool } from '@repo/novaflow-database';
import { type Clock, systemClock } from '@repo/novaflow-shared-kernel';
import { type ResolvedShare, resolveShareRow } from '@repo/sharing';
// `./pg` subpath types resolved via a tsconfig `paths` mapping to source (apps/api uses classic
// moduleResolution 'node', which ignores exports maps at compile time); Node resolves it at runtime.
import { PgShareRepository } from '@repo/sharing/pg';

/**
 * 055 T015 — resolve a share token into a principal-DISTINCT identity (FR-012/FR-030).
 *
 * A share/guest/intake/embed token is resolved through the framework-agnostic `@repo/sharing`
 * resolver into a {@link TokenPrincipal}. This identity is DELIBERATELY a different shape from the
 * member {@link import('./context').Principal}: it carries NO `role` and NO member `accountId`, so it
 * can NEVER be passed to the member authorization seam (`authorize`) or escalate to a logged-in member
 * principal. The server-resolved scope on the token row is the SOLE authority — client input is ignored.
 *
 * `kind` selects the trust boundary:
 *  - `public_read` — anonymous in-scope read.
 *  - `guest`       — a named guest: in-scope read + comment, attributed to a stable guest identity.
 *  - `intake`      — the reserved intake/system actor (the only anonymous write); never a member.
 *  - `embed`       — anonymous, plan-gated, NovaQL-backed in-scope read.
 */
export interface TokenPrincipal extends ResolvedShare {
  /** A stable, principal-distinct actor id for audit attribution (never a member account id). */
  actorId: string;
}

/**
 * The reserved intake/system actor id for a workspace (FR-019). Intake-created nodes and their audit
 * entries are attributed to THIS id, never a forged member identity. Deterministic per workspace so the
 * activity feed can recognize intake-originated activity.
 */
export function intakeActorId(workspaceId: string): string {
  return `intake:${workspaceId}`;
}

/** The stable guest actor id for a guest share (FR-012/FR-014): bound to the share, not a member. */
export function guestActorId(shareId: string): string {
  return `guest:${shareId}`;
}

export interface TokenPrincipalDeps {
  pool: Pool;
  clock?: Clock;
}

/**
 * Resolve a presented token into a {@link TokenPrincipal}, or throw a typed resolution error
 * (SHARE_NOT_FOUND / SHARE_REVOKED / SHARE_EXPIRED — all 404 at the boundary, FR-005/FR-028). NEVER
 * returns a member principal. The repository lookup is by the UNIQUE token index; the row carries its
 * own `workspace_id`, which becomes the only workspace this identity may reach (Art. II).
 */
export async function resolveTokenPrincipal(
  token: string,
  deps: TokenPrincipalDeps,
): Promise<TokenPrincipal> {
  const repo = new PgShareRepository(deps.pool);
  const row = await repo.resolveByToken(token);
  const resolved = resolveShareRow(row, deps.clock ?? systemClock);
  const actorId =
    resolved.kind === 'intake'
      ? intakeActorId(resolved.workspaceId)
      : resolved.kind === 'guest'
        ? guestActorId(resolved.shareId)
        : `share:${resolved.shareId}`;
  return { ...resolved, actorId };
}
