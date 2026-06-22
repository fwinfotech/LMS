import { describe, expect, it } from 'vitest';

import { type FollowerResolverDeps, resolveFollowers } from './followers';

/** Build a resolver over a small in-memory graph: followers per node + a part_of parent chain. */
function deps(
  followers: Record<string, string[]>,
  parents: Record<string, string | null>,
): FollowerResolverDeps {
  return {
    directFollowers: async (id) => followers[id] ?? [],
    parentOf: async (id) => parents[id] ?? null,
  };
}

describe('resolveFollowers (FR-015, FR-016, FR-017)', () => {
  it('resolves direct followers of the target', async () => {
    const r = await resolveFollowers(deps({ t: ['x', 'y'] }, { t: null }), { targetId: 't', actorId: 'z' });
    expect(r.recipients.sort()).toEqual(['x', 'y']);
  });

  it('cascades along part_of ancestors (follow an epic → notified of child activity)', async () => {
    // task -> epic (part_of). A follower of the epic is notified of activity on the task.
    const d = deps({ task: ['t-follower'], epic: ['e-follower'] }, { task: 'epic', epic: null });
    const r = await resolveFollowers(d, { targetId: 'task', actorId: 'author' });
    expect(r.recipients.sort()).toEqual(['e-follower', 't-follower']);
  });

  it('suppresses the activity author even when they follow (self-notification, FR-017)', async () => {
    const d = deps({ task: ['author', 'other'] }, { task: null });
    const r = await resolveFollowers(d, { targetId: 'task', actorId: 'author' });
    expect(r.recipients).toEqual(['other']);
  });

  it('dedups a recipient who follows both the node and an ancestor', async () => {
    const d = deps({ task: ['dup'], epic: ['dup'] }, { task: 'epic', epic: null });
    const r = await resolveFollowers(d, { targetId: 'task', actorId: 'author' });
    expect(r.recipients).toEqual(['dup']);
  });

  it('bounds fan-out at maxRecipients and flags truncation', async () => {
    const many = Array.from({ length: 10 }, (_, i) => `f${i}`);
    const d = deps({ t: many }, { t: null });
    const r = await resolveFollowers(d, { targetId: 't', actorId: 'z', maxRecipients: 3 });
    expect(r.recipients).toHaveLength(3);
    expect(r.truncated).toBe(true);
  });
});
