/**
 * Permission level ladder (FR-009): `read < comment < write < admin`. Each higher level subsumes the
 * capabilities of the levels beneath it. `none` is the implicit zero — no access — and is not a grantable
 * level; it is the result of an effective-permission computation that finds nothing applicable.
 */
export type PermissionLevel = 'read' | 'comment' | 'write' | 'admin';

/** The ordered ladder, least → most permissive. */
export const PERMISSION_LEVELS: readonly PermissionLevel[] = ['read', 'comment', 'write', 'admin'];

/** The computed effective level, including the absence of any access. */
export type EffectiveLevel = PermissionLevel | 'none';

const RANK: Record<EffectiveLevel, number> = {
  none: 0,
  read: 1,
  comment: 2,
  write: 3,
  admin: 4,
};

export function isPermissionLevel(value: unknown): value is PermissionLevel {
  return typeof value === 'string' && (PERMISSION_LEVELS as readonly string[]).includes(value);
}

/** Numeric rank for ordering (private ladder); `none` is below every grantable level. */
export function levelRank(level: EffectiveLevel): number {
  return RANK[level];
}

/** True when `a` is at least as permissive as `b` (FR-009, FR-020 ladder check). */
export function atLeastLevel(a: EffectiveLevel, b: EffectiveLevel): boolean {
  return RANK[a] >= RANK[b];
}

/**
 * Most-permissive resolution (FR-017): the single highest level among the inputs. The empty set
 * resolves to `none` (no applicable grant ⇒ no access).
 */
export function maxLevel(levels: readonly EffectiveLevel[]): EffectiveLevel {
  let best: EffectiveLevel = 'none';
  for (const l of levels) {
    if (RANK[l] > RANK[best]) best = l;
  }
  return best;
}
