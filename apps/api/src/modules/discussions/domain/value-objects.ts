/**
 * 049 — pure value objects for discussions-depth. No I/O. These encode the depth cap, the
 * order-independent conversation identity, the per-org DM scope, and the derived content state.
 */

/** `share_course` (default, fail-closed) | `org` (widened per-org). */
export type DmScope = 'share_course' | 'org';

export const DEFAULT_MAX_REPLY_DEPTH = 3;
export const DEFAULT_DM_SCOPE: DmScope = 'share_course';
export const DEFAULT_EDIT_WINDOW_MINUTES = 15;

export const isDmScope = (v: string): v is DmScope => v === 'share_course' || v === 'org';

/** The bounded reply nesting depth (D1/FR-002). Top-level = 0; a reply re-parents at the cap. */
export const ReplyDepth = {
  /** depth of a reply whose parent is at `parentDepth`, capped at `maxDepth`. */
  compute(parentDepth: number, maxDepth: number): number {
    return Math.min(parentDepth + 1, maxDepth);
  },
  /** true when a reply under `parentDepth` would exceed the cap and must re-parent to its ancestor. */
  exceedsCap(parentDepth: number, maxDepth: number): boolean {
    return parentDepth + 1 > maxDepth;
  },
} as const;

/** The order-independent identity of a one-to-one conversation (D4/INV-4). `of(a,b) === of(b,a)`. */
export const ParticipantKey = {
  of(a: string, b: string): string {
    return [a, b].sort().join(':');
  },
} as const;

/** Derived `visible | hidden | removed` from the moderation/delete timestamps (not stored). */
export type ContentStateValue = 'visible' | 'hidden' | 'removed';

export const ContentState = {
  of(state: { hiddenAt?: Date | null; removedAt?: Date | null }): ContentStateValue {
    if (state.removedAt != null) return 'removed';
    if (state.hiddenAt != null) return 'hidden';
    return 'visible';
  },
  /** ordinary members see a tombstone (no body) when hidden or removed. */
  isTombstoned(state: { hiddenAt?: Date | null; removedAt?: Date | null }): boolean {
    return ContentState.of(state) !== 'visible';
  },
} as const;
