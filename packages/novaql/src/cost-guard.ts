import { DomainError, type ErrorCode } from '@repo/novaflow-shared-kernel';

/**
 * Traversal cost guard (FR-009, SC-010). A recursive NovaQL traversal is bounded on two axes so a
 * deep or fan-heavy graph can never run unbounded: a maximum hop depth and a maximum number of
 * distinct visited nodes. Exceeding either yields a typed {@link TraversalLimitError} (machine
 * readable code, never a 500 / hang).
 *
 * These are mirrored into the recursive-CTE SQL the planner emits (the SQL also enforces depth/visited
 * so the database does not over-scan) and re-checked in the executor against the produced row count.
 */

/** Documented default maximum traversal depth when a query omits an explicit `depth(n)` bound. */
export const DEFAULT_MAX_DEPTH = 32;

/** Hard ceiling on an explicitly-requested depth; a larger `depth(n)` is itself a limit error. */
export const MAX_DEPTH = 64;

/** Maximum number of distinct nodes a single traversal may visit before the guard trips. */
export const MAX_VISITED_NODES = 10_000;

/**
 * Thrown when a traversal would exceed the depth or visited-node cap. Maps to a machine-readable
 * error code via the standard domain-error filter (HTTP 422 — bad/over-large request, not a 500).
 */
export class TraversalLimitError extends DomainError {
  readonly code: ErrorCode = 'QUOTA_EXCEEDED';
  readonly httpStatus = 422;

  constructor(message: string, details?: Record<string, unknown>) {
    super(message, details);
  }
}

/**
 * Resolve the effective depth for a traversal: the explicit `depth(n)` when present (validated to be
 * a positive integer no larger than {@link MAX_DEPTH}), otherwise {@link DEFAULT_MAX_DEPTH}. A
 * non-positive or oversized depth is a typed limit error, never a silent clamp.
 */
export function effectiveDepth(requested?: number): number {
  if (requested === undefined) return DEFAULT_MAX_DEPTH;
  if (!Number.isInteger(requested) || requested < 1) {
    throw new TraversalLimitError('Traversal depth must be a positive integer', {
      requested,
    });
  }
  if (requested > MAX_DEPTH) {
    throw new TraversalLimitError(`Traversal depth ${requested} exceeds the maximum of ${MAX_DEPTH}`, {
      requested,
      max: MAX_DEPTH,
    });
  }
  return requested;
}

/** Assert the produced visited-node count is within the cap; throws {@link TraversalLimitError}. */
export function assertWithinVisitedCap(visited: number): void {
  if (visited > MAX_VISITED_NODES) {
    throw new TraversalLimitError(
      `Traversal visited ${visited} nodes, exceeding the cap of ${MAX_VISITED_NODES}`,
      { visited, max: MAX_VISITED_NODES },
    );
  }
}
