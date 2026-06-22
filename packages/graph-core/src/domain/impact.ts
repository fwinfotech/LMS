import type { ID } from './types';

/**
 * Impact analysis (PRD §6.1): given a node, return the upstream + downstream dependency
 * sets and mark any cycles. Pure — operates on a normalized "needs" relation so it is
 * unit-testable without a database.
 *
 * Normalization: an edge `A depends_on B` and `B blocks A` both mean "A needs B".
 * - upstream(root)   = nodes root (transitively) needs   → follow needs-forward.
 * - downstream(root) = nodes that (transitively) need root → follow needs-backward.
 * - cycles           = strongly-connected components (size ≥ 2, or self-loops) within the
 *   affected component, found with Tarjan's algorithm.
 */
export interface NeedsEdge {
  /** The dependent. */
  from: ID;
  /** What `from` needs. */
  to: ID;
}

export interface ImpactResult {
  root: ID;
  upstream: ID[];
  downstream: ID[];
  cycles: ID[][];
}

export interface ImpactOptions {
  maxDepth?: number;
}

function addEdge(map: Map<ID, Set<ID>>, key: ID, value: ID): void {
  let set = map.get(key);
  if (!set) {
    set = new Set();
    map.set(key, set);
  }
  set.add(value);
}

function buildAdjacency(edges: readonly NeedsEdge[]): {
  forward: Map<ID, Set<ID>>;
  backward: Map<ID, Set<ID>>;
} {
  const forward = new Map<ID, Set<ID>>();
  const backward = new Map<ID, Set<ID>>();
  for (const { from, to } of edges) {
    addEdge(forward, from, to);
    addEdge(backward, to, from);
  }
  return { forward, backward };
}

function bfs(root: ID, adjacency: Map<ID, Set<ID>>, maxDepth: number): Set<ID> {
  const reached = new Set<ID>();
  let frontier: ID[] = [root];
  let depth = 0;
  while (frontier.length > 0 && depth < maxDepth) {
    const next: ID[] = [];
    for (const node of frontier) {
      for (const neighbor of adjacency.get(node) ?? []) {
        if (neighbor !== root && !reached.has(neighbor)) {
          reached.add(neighbor);
          next.push(neighbor);
        }
      }
    }
    frontier = next;
    depth += 1;
  }
  return reached;
}

/** Tarjan's strongly-connected-components over the forward "needs" graph. */
function findCycles(nodes: Iterable<ID>, forward: Map<ID, Set<ID>>): ID[][] {
  let index = 0;
  const indices = new Map<ID, number>();
  const lowlink = new Map<ID, number>();
  const onStack = new Set<ID>();
  const stack: ID[] = [];
  const cycles: ID[][] = [];

  const strongConnect = (v: ID): void => {
    indices.set(v, index);
    lowlink.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);

    for (const w of forward.get(v) ?? []) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const component: ID[] = [];
      let w: ID;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        component.push(w);
      } while (w !== v);
      const isSelfLoop = component.length === 1 && (forward.get(v)?.has(v) ?? false);
      if (component.length > 1 || isSelfLoop) cycles.push(component.sort());
    }
  };

  for (const v of nodes) {
    if (!indices.has(v)) strongConnect(v);
  }
  return cycles;
}

export function computeImpact(
  root: ID,
  edges: readonly NeedsEdge[],
  options: ImpactOptions = {},
): ImpactResult {
  const maxDepth = options.maxDepth ?? Number.POSITIVE_INFINITY;
  const { forward, backward } = buildAdjacency(edges);

  const upstream = bfs(root, forward, maxDepth);
  const downstream = bfs(root, backward, maxDepth);

  // Affected component = root + everything reachable either direction (cycles ignore depth).
  const affected = new Set<ID>([root]);
  for (const n of bfs(root, forward, Number.POSITIVE_INFINITY)) affected.add(n);
  for (const n of bfs(root, backward, Number.POSITIVE_INFINITY)) affected.add(n);

  const restricted = new Map<ID, Set<ID>>();
  for (const node of affected) {
    const outs = forward.get(node);
    if (outs) restricted.set(node, new Set([...outs].filter((t) => affected.has(t))));
  }
  const cycles = findCycles(affected, restricted);

  return {
    root,
    upstream: [...upstream].sort(),
    downstream: [...downstream].sort(),
    cycles,
  };
}

/** Map graph edges (with a type) to the normalized needs relation. */
export function toNeedsEdges(
  edges: readonly { from: ID; to: ID; type: string }[],
): NeedsEdge[] {
  const out: NeedsEdge[] = [];
  for (const e of edges) {
    if (e.type === 'depends_on') out.push({ from: e.from, to: e.to });
    else if (e.type === 'blocks') out.push({ from: e.to, to: e.from }); // A blocks B ⇒ B needs A
  }
  return out;
}
