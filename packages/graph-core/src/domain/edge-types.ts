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
] as const;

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
