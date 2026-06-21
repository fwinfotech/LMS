import type { NodeRef, PolicyService, Principal } from '@novaflow/permissions';
import { ShareScope } from '@novaflow/permissions';
import { ValidationFailedError } from '@novaflow/shared-kernel';

/**
 * The kind of a share (055 FR-001). Each kind opens a DISTINCT trust boundary:
 *  - `public_read` — anonymous read of the explicit node scope (US1).
 *  - `guest`       — a named guest principal: in-scope read + comment, nothing more (US2).
 *  - `intake`      — a published public form: the only anonymous WRITE path (US3).
 *  - `embed`       — a plan-gated, NovaQL-backed, leak-proof public embed (US4).
 */
export type ShareKind = 'public_read' | 'guest' | 'intake' | 'embed';

export const SHARE_KINDS: readonly ShareKind[] = ['public_read', 'guest', 'intake', 'embed'];

export function isShareKind(value: unknown): value is ShareKind {
  return typeof value === 'string' && (SHARE_KINDS as readonly string[]).includes(value);
}

/**
 * The explicit scope of a share (055 FR-001/FR-007). The SERVER-resolved scope is the sole authority;
 * a public client can never widen it. A scope carries an explicit node-id set (the leak-filtered set
 * built via {@link ShareScope.forShare}) and/or a saved-NovaQL query reference (used by embeds, whose
 * result set is filtered to `nodeIds` at resolution so the query can never surface an out-of-scope node).
 */
export interface ShareScopeRef {
  /** The explicit, leak-filtered set of in-scope node ids. */
  nodeIds: string[];
  /** For an embed: the NovaQL query string executed at resolution and then scope-filtered. */
  query?: string;
}

/** A durable share record (055 FR-001) — a row, NOT a graph node. Workspace-keyed (Art. II). */
export interface Share {
  id: string;
  workspaceId: string;
  kind: ShareKind;
  /** The high-entropy unguessable token (the public resolution key). */
  token: string;
  /** The creating principal's account id (the audit actor). */
  createdBy: string | null;
  scope: ShareScopeRef;
  /** Optional expiry; null = no expiry (the chosen default, spec Assumptions). */
  expiresAt: string | null;
  /** Durable revocation marker; null = active. Revocation is a soft mark, never a destructive delete. */
  revokedAt: string | null;
  created: string;
  updated: string;
}

/**
 * Build a share's leak-proof node scope (055 FR-003/FR-004). The scope is constructed EXCLUSIVELY via
 * {@link ShareScope.forShare} so a share can NEVER contain a node the sharer cannot read. An empty
 * effective (post-leak-filter) scope is rejected with a machine-readable validation error — never a 500
 * and never a useless/surprising open link.
 *
 * `nodes` are the candidate nodes the sharer asked to share; the leak filter silently drops any the
 * sharer cannot read (US1 scenario 3). The returned id set is what gets persisted into `scope.nodeIds`.
 */
export function buildShareScopeIds(
  sharer: Principal,
  policy: PolicyService,
  nodes: readonly NodeRef[],
): string[] {
  const scope = ShareScope.forShare(sharer, policy, nodes);
  if (scope.size === 0) {
    throw new ValidationFailedError(
      'A share must contain at least one node the sharer can read',
      { reason: 'EMPTY_SCOPE' },
    );
  }
  return nodes.filter((n) => scope.has(n.id)).map((n) => n.id);
}
