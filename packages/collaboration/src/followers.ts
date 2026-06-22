/**
 * Follower resolution + `part_of` cascade + self-suppression (050 US3). Pure domain logic (Art. X):
 * given a target node and a way to read direct followers + ancestors, resolve the deduped recipient set
 * for an activity event, with the activity author dropped (self-notification suppression, FR-017).
 *
 * Cascade direction (spec Assumptions): subscriptions cascade DOWNWARD along `part_of` — following an
 * ancestor delivers notifications for activity on its descendants. So for an activity on node T we walk
 * T's `part_of` ANCESTORS (T, T's parent, grandparent, …) and union the direct followers of each. The
 * walk is bounded (maxDepth) and `part_of` containment is acyclic by construction.
 */

export interface FollowerResolverDeps {
  /** Account ids directly subscribed to a node (live `subscribed_to` edges → node). */
  directFollowers: (nodeId: string) => Promise<string[]>;
  /** The node's `part_of` parent id, or null when it has none (a root). */
  parentOf: (nodeId: string) => Promise<string | null>;
}

export interface ResolveFollowersInput {
  /** The node the activity happened on. */
  targetId: string;
  /** The acting principal; never a recipient of their own action (FR-017). */
  actorId: string;
  /** Bound the ancestor walk (defensive; the chain is acyclic and usually shallow). */
  maxDepth?: number;
  /** Cap the fan-out recipient count so a high-fan-out epic never produces an unbounded set (FR-016). */
  maxRecipients?: number;
}

export interface ResolveFollowersResult {
  /** Deduped recipient account ids, actor excluded, capped at maxRecipients. */
  recipients: string[];
  /** True when the recipient set was truncated by maxRecipients (observability/metrics). */
  truncated: boolean;
}

/**
 * Resolve the recipient set for an activity event (FR-015, FR-016, FR-017). Walks the target's
 * `part_of` ancestor chain, unions each ancestor's direct followers, dedups, drops the actor, and caps
 * at `maxRecipients`. Deterministic given the resolver's outputs.
 */
export async function resolveFollowers(
  deps: FollowerResolverDeps,
  input: ResolveFollowersInput,
): Promise<ResolveFollowersResult> {
  const maxDepth = input.maxDepth ?? 64;
  const maxRecipients = input.maxRecipients ?? 5000;
  const recipients: string[] = [];
  const seenRecipients = new Set<string>();
  const visitedNodes = new Set<string>();
  let truncated = false;

  let current: string | null = input.targetId;
  for (let depth = 0; current && depth < maxDepth; depth++) {
    if (visitedNodes.has(current)) break; // defensive against a corrupt cycle
    visitedNodes.add(current);
    const followers = await deps.directFollowers(current);
    for (const f of followers) {
      if (f === input.actorId) continue; // self-notification suppression (FR-017)
      if (seenRecipients.has(f)) continue;
      if (recipients.length >= maxRecipients) {
        truncated = true;
        break;
      }
      seenRecipients.add(f);
      recipients.push(f);
    }
    if (truncated) break;
    current = await deps.parentOf(current);
  }

  return { recipients, truncated };
}
