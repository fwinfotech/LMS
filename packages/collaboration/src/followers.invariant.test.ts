import { describe, expect, it } from 'vitest';

import { type PartOfNode,resolveThreadRoot } from './comments';
import { type FollowerResolverDeps, resolveFollowers } from './followers';

/**
 * INV-5 Thread-root integrity (Art. I) + INV-6 Self-notification suppression (SC-007).
 *
 * INV-5: every reply's thread resolves to EXACTLY ONE non-Comment root target via `part_of`. We assert
 * this over randomized reply chains of varying depth: the resolved root is always the single underlying
 * target node, never a Comment.
 *
 * INV-6: a member who AUTHORS an activity event is never in the recipient set even when following the
 * node and/or following an ancestor of it. We assert this over randomized follower configurations where
 * the author is deliberately injected as a follower at multiple levels.
 */
describe('INV-5: thread root resolves to exactly one non-Comment root target', () => {
  it('holds for randomized reply chains of varying depth', async () => {
    for (let trial = 0; trial < 50; trial++) {
      const depth = 1 + Math.floor(Math.random() * 12);
      const graph = new Map<string, PartOfNode>();
      const rootId = `root-${trial}`;
      // The single non-Comment root target.
      graph.set(rootId, { id: rootId, type: 'Task', parentId: null });
      let parent = rootId;
      let leaf = rootId;
      for (let i = 0; i < depth; i++) {
        const id = `c-${trial}-${i}`;
        graph.set(id, { id, type: 'Comment', parentId: parent });
        parent = id;
        leaf = id;
      }
      const resolved = await resolveThreadRoot(leaf, async (id) => graph.get(id) ?? null);
      expect(resolved.id).toBe(rootId);
      expect(resolved.type).not.toBe('Comment');
      // Exactly one root: resolving from any node in the chain yields the same root.
      for (const id of graph.keys()) {
        if (graph.get(id)!.type !== 'Comment') continue;
        const r = await resolveThreadRoot(id, async (x) => graph.get(x) ?? null);
        expect(r.id).toBe(rootId);
      }
    }
  });
});

describe('INV-6: the activity author is never notified of their own action', () => {
  function deps(
    followers: Record<string, string[]>,
    parents: Record<string, string | null>,
  ): FollowerResolverDeps {
    return {
      directFollowers: async (id) => followers[id] ?? [],
      parentOf: async (id) => parents[id] ?? null,
    };
  }

  it('holds across randomized configs where the author follows the node and its ancestors', async () => {
    for (let trial = 0; trial < 50; trial++) {
      const author = 'author';
      const levels = 1 + Math.floor(Math.random() * 5);
      const followers: Record<string, string[]> = {};
      const parents: Record<string, string | null> = {};
      let child = `n-${trial}-0`;
      for (let i = 0; i < levels; i++) {
        const node = `n-${trial}-${i}`;
        const others = Array.from({ length: Math.floor(Math.random() * 4) }, (_, k) => `m-${trial}-${i}-${k}`);
        // The author is injected as a follower at every level (and sometimes more than once).
        followers[node] = [author, ...others, author];
        parents[node] = i + 1 < levels ? `n-${trial}-${i + 1}` : null;
        if (i === 0) child = node;
      }
      const r = await resolveFollowers(deps(followers, parents), { targetId: child, actorId: author });
      expect(r.recipients).not.toContain(author);
    }
  });
});
