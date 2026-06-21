/** System edge types (PRD §5.1); workspaces may register custom edge types too. */
export const SYSTEM_EDGE_TYPES = [
  'depends_on',
  'blocks',
  'informs',
  'created_by',
  'part_of',
  'mentions',
  'assigned_to',
  'child_of',
  'relates_to',
  // 050 collaboration: a member reacts to a target (comment or any node) with an emoji carried in
  // edge properties. Modeled as an add-wins observed-remove OR-set (folded over live/tombstoned edges)
  // so concurrent add/remove converge. Natural key (reactor, emoji, target) is enforced by a unique
  // partial index (migration 0012). A durable system edge so it validates and is traversable.
  'reacted_to',
  // 050 collaboration: a member follows/subscribes to a node. Natural key (follower, node) enforced by
  // a unique partial index (migration 0012). Notifications cascade to followers of ancestors via
  // `part_of`. A durable system edge.
  'subscribed_to',
  // 056: fine-grained authorization grant edge (permissions ARE edges). Subject (from) → target (to),
  // level in properties. A system type so it validates and is protected from arbitrary client mutation.
  'granted_access',
  // 058: attachment link edge. attachment (from) → target entity (to). A durable system edge so it
  // validates and is traversable from the entity, but it is deliberately NOT in DEPENDENCY_EDGE_TYPES,
  // so an attachment never enters dependency/impact/cycle traversal (an attached file is not a
  // scheduling dependency). One attached_to per attachment (INV-ONE-EDGE-PER-ATTACHMENT).
  'attached_to',
  // 051 notifications: a notification node → its subject (source) node. Links each notification to the
  // entity it is about so the inbox can deep-link and graph traversal sees the relationship (FR-005,
  // Key Entities). Direction is notification (from) → source (to); cardinality is one source per
  // notification (a notification is about exactly one subject). The `subscribed_to` edge that sources
  // follower notifications is owned by Epic 050 and is NOT re-registered here.
  'notified_about',
  // 054 time-tracking: a TimeEntry (from) → the Task it tracks (to). A task's total tracked time is the
  // exact sum over inbound `tracked_for` (INV-TIME-SUM). One Task per TimeEntry. A durable system edge so
  // it validates and is traversable, but deliberately NOT in DEPENDENCY_EDGE_TYPES — tracked time is not a
  // scheduling dependency and must never enter dependency/impact/cycle traversal.
  'tracked_for',
  // 057 SCIM provisioning: a member account (carried in edge properties 'actor', since accounts are not
  // nodes) belongs to a SCIM Group/Team node. The edge is a self-edge on the group node so it satisfies
  // the nodes FK; deprovision = tombstone the membership edge (FR-011/FR-012). A durable system edge so
  // it validates and 056's group grants traverse it; deliberately NOT in DEPENDENCY_EDGE_TYPES.
  'membership',
  // 057 legal hold (FR-032/FR-033): a veto edge from a legal_hold node (from) → a covered node (to). The
  // retention sweeper and the eraser refuse to remove/destroy any node with a LIVE inbound legal_hold
  // edge. Release tombstones the edge. RESERVED below so it can never be minted through the generic edge
  // surface (which would forge a deletion veto); only the dedicated LegalHoldService path creates it.
  'legal_hold',
] as const;

/**
 * Privileged edge types that carry authorization semantics and must NEVER be created through the
 * generic edge surface (CRITICAL-1, 056 FR-012/SC-007). A `granted_access` edge confers an effective
 * permission level, and the effective-permission engine trusts ANY live one indiscriminately — so
 * creating one via the generic `linkNodes` path (member-allowed `edge:create`) would bypass the
 * dedicated grant route's no-escalation gate and let any member self-grant admin. These types may only
 * be created through their dedicated, separately-authorized path (e.g. `createGrant`), which is the sole
 * caller permitted to construct them. `linkNodes` refuses them by construction (AUTHZ-TRUST-SPINE).
 */
export const RESERVED_EDGE_TYPES = ['granted_access', 'legal_hold'] as const;

/** True when an edge type is reserved/privileged and forbidden on the generic edge surface. */
export function isReservedEdgeType(type: string): boolean {
  return (RESERVED_EDGE_TYPES as readonly string[]).includes(type);
}

/** Edge types that participate in dependency/impact analysis (PRD §6.1, §8.4). */
export const DEPENDENCY_EDGE_TYPES = ['depends_on', 'blocks'] as const;

/**
 * Ephemeral, expiry-bounded edge types that are RECOGNIZED but are deliberately NOT durable system
 * edges and NEVER participate in dependency/impact/time-travel traversal (052, FR-012). `viewing`
 * (presence: who is looking at a node right now) is the first such type: it is stored in a dedicated
 * `presence` table, not the `edges` table, so it cannot leak into any graph traversal by construction
 * (INV-PRESENCE-NOT-IN-GRAPH). It is listed here only so the edge-type vocabulary recognizes the name.
 */
export const EPHEMERAL_EDGE_TYPES = ['viewing'] as const;

/** Every edge-type name the system recognizes (durable system edges + ephemeral/presence edges). */
export const RECOGNIZED_EDGE_TYPES = [...SYSTEM_EDGE_TYPES, ...EPHEMERAL_EDGE_TYPES] as const;

export class EdgeTypeRegistry {
  private readonly types: Set<string>;

  constructor(seed: readonly string[] = RECOGNIZED_EDGE_TYPES) {
    this.types = new Set(seed);
  }

  register(name: string): void {
    this.types.add(name);
  }

  has(name: string): boolean {
    return this.types.has(name);
  }

  list(): string[] {
    return [...this.types];
  }
}
