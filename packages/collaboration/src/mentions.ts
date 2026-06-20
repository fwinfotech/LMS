/**
 * Mention parsing, resolution, and reconciliation (050 US2). Pure, framework-agnostic (Art. X) so web,
 * mobile, and the sync-server share one implementation. Mentions are referenced in a comment body by a
 * stable handle, `@handle`; the exact rendering syntax is a UI concern resolved to account ids
 * server-side (spec Assumptions). One `mentions` edge per DISTINCT resolved member regardless of how
 * many times referenced (FR-007).
 */

/**
 * Extract the distinct mention handles from a body. A handle is `@` followed by handle characters
 * (letters, digits, `_`, `.`, `-`). De-duplicated, in first-appearance order. The leading `@` is
 * stripped. Empty/`@` alone yields nothing.
 */
export function parseMentionHandles(body: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const re = /@([A-Za-z0-9_.-]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    const handle = m[1]!;
    const key = handle.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(handle);
    }
  }
  return out;
}

export interface MentionResolution {
  /** Distinct resolved member account ids (one per member, FR-007). */
  resolved: string[];
  /** Handles that did not resolve to a workspace member (FR-012). Reported in response meta. */
  unresolved: string[];
}

/**
 * Resolve parsed handles to workspace-member account ids (FR-007, FR-012). `resolveHandle` maps a
 * handle to an account id or null when it is not a resolvable member. The result de-dups account ids
 * (two handles that map to the same member yield one edge) and collects unresolved handles for the
 * response meta — the body text is saved as written regardless (the caller never errors on these).
 */
export function resolveMentions(
  handles: readonly string[],
  resolveHandle: (handle: string) => string | null,
): MentionResolution {
  const resolved: string[] = [];
  const seen = new Set<string>();
  const unresolved: string[] = [];
  for (const handle of handles) {
    const accountId = resolveHandle(handle);
    if (accountId == null) {
      unresolved.push(handle);
      continue;
    }
    if (!seen.has(accountId)) {
      seen.add(accountId);
      resolved.push(accountId);
    }
  }
  return { resolved, unresolved };
}

export interface MentionReconcileResult {
  /** Account ids to create a new `mentions` edge for (in `desired` but not `current`). */
  toAdd: string[];
  /** Account ids whose `mentions` edge should be tombstoned (in `current` but not `desired`). */
  toRemove: string[];
}

/**
 * Compute the add/remove sets to make the live `mentions` edge set match the body's resolved mentions
 * on edit (FR-011). Adds edges for newly referenced members; removes edges for references that were
 * deleted. Order-stable (desired order for adds, current order for removes). Idempotent: when the sets
 * already match, both lists are empty (no edge churn, no spurious notifications).
 */
export function reconcileMentions(
  current: readonly string[],
  desired: readonly string[],
): MentionReconcileResult {
  const currentSet = new Set(current);
  const desiredSet = new Set(desired);
  const toAdd = desired.filter((id) => !currentSet.has(id));
  const toRemove = current.filter((id) => !desiredSet.has(id));
  return { toAdd, toRemove };
}
