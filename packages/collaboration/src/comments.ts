import { ValidationFailedError } from '@repo/novaflow-shared-kernel';

/** Maximum comment body length (FR-006). Bodies above this are rejected with a typed error. */
export const MAX_COMMENT_BODY_LENGTH = 10_000;

/**
 * Validate a comment body (FR-006, Art. IX). Empty/whitespace-only and oversized bodies are rejected
 * with a typed ValidationFailedError carrying a machine-readable reason — the route maps this to a
 * VALIDATION_FAILED (422) envelope, never a 500. Returns the trimmed body on success.
 */
export function validateCommentBody(body: unknown, max = MAX_COMMENT_BODY_LENGTH): string {
  if (typeof body !== 'string') {
    throw new ValidationFailedError('Comment body must be a string', { reason: 'BODY_NOT_STRING' });
  }
  const trimmed = body.trim();
  if (trimmed.length === 0) {
    throw new ValidationFailedError('Comment body must not be empty', { reason: 'BODY_EMPTY' });
  }
  if (body.length > max) {
    throw new ValidationFailedError('Comment body exceeds the maximum length', {
      reason: 'BODY_TOO_LONG',
      max,
      length: body.length,
    });
  }
  return trimmed;
}

/** A minimal node shape the root-resolution walk needs (the target a comment is `part_of`). */
export interface PartOfNode {
  id: string;
  type: string;
  /** The id this node is `part_of` (its parent target), or null when it is itself a root. */
  parentId: string | null;
}

/**
 * Resolve a comment thread's root target (INV-5, FR-003). A reply is a Comment `part_of` a parent
 * Comment; the parent may be `part_of` another Comment, and so on, until the first NON-Comment node —
 * the thread root. Walking the `part_of` chain via the supplied lookup yields exactly one root.
 *
 * `resolve(id)` returns the node for an id (or null if missing). A bounded walk (maxDepth) guards
 * against a pathological/corrupt chain; a chain that never reaches a non-Comment root throws a typed
 * error rather than looping. `part_of` containment is acyclic by construction (Art. I), so a healthy
 * chain always terminates.
 */
export async function resolveThreadRoot(
  startId: string,
  resolve: (id: string) => Promise<PartOfNode | null>,
  maxDepth = 64,
): Promise<PartOfNode> {
  let current = await resolve(startId);
  if (!current) {
    throw new ValidationFailedError('Comment thread start node not found', { id: startId, reason: 'ROOT_NOT_FOUND' });
  }
  const seen = new Set<string>();
  for (let depth = 0; depth < maxDepth; depth++) {
    if (current.type !== 'Comment') return current;
    if (seen.has(current.id)) {
      throw new ValidationFailedError('Comment thread contains a cycle', { id: current.id, reason: 'THREAD_CYCLE' });
    }
    seen.add(current.id);
    if (!current.parentId) {
      throw new ValidationFailedError('Comment thread has no root target', { id: current.id, reason: 'THREAD_NO_ROOT' });
    }
    const next = await resolve(current.parentId);
    if (!next) {
      throw new ValidationFailedError('Comment thread parent not found', { id: current.parentId, reason: 'THREAD_PARENT_MISSING' });
    }
    current = next;
  }
  throw new ValidationFailedError('Comment thread exceeded maximum depth', { reason: 'THREAD_TOO_DEEP' });
}

/** A comment with a creation timestamp + id, for deterministic ordering. */
export interface OrderableComment {
  id: string;
  created: string | Date;
}

/**
 * Deterministic chronological ordering for a comment list (FR-004). Oldest first by `created`; ties
 * break by id so the order is total and stable regardless of DB row order. Pure — does not mutate the
 * input array.
 */
export function orderCommentsChronologically<T extends OrderableComment>(comments: readonly T[]): T[] {
  return [...comments].sort((a, b) => {
    const ta = new Date(a.created).getTime();
    const tb = new Date(b.created).getTime();
    if (ta !== tb) return ta - tb;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}
