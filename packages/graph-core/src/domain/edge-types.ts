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

export class EdgeTypeRegistry {
  private readonly types: Set<string>;

  constructor(seed: readonly string[] = SYSTEM_EDGE_TYPES) {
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
