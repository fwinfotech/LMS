import type { EffectivePermission, GraphNode } from '@repo/novaflow-api-client';

/**
 * 056 (FR-002/FR-027): a read-only view-model surfacing a node's recorded creator and the principal's
 * effective level on it. Reuses the shared `@repo/novaflow-api-client` types so neither platform
 * re-implements the shape. Authority is the SERVER's — `level` comes from the effective-permission
 * preview, never from a client role. The mobile node surface renders these read-only.
 */
export interface NodeAccessView {
  /** The recorded creator, or null for a workspace-administered (creatorless) node. */
  creator: string | null;
  /** Whether ownership is recorded at all (false ⇒ workspace-administered). */
  hasCreator: boolean;
  /** The principal's effective level on the node (`none` when no access applies). */
  level: EffectivePermission['level'];
  /** Convenience affordance flags derived from the level ladder (read < comment < write < admin). */
  canComment: boolean;
  canWrite: boolean;
  canAdmin: boolean;
}

const RANK: Record<EffectivePermission['level'], number> = {
  none: 0,
  read: 1,
  comment: 2,
  write: 3,
  admin: 4,
};

export function nodeAccessView(node: Pick<GraphNode, 'createdBy'>, eff: EffectivePermission): NodeAccessView {
  const rank = RANK[eff.level];
  return {
    creator: node.createdBy,
    hasCreator: node.createdBy != null,
    level: eff.level,
    canComment: rank >= RANK.comment,
    canWrite: rank >= RANK.write,
    canAdmin: rank >= RANK.admin,
  };
}
