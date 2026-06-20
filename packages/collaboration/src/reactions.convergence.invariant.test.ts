import { describe, expect, it } from 'vitest';

import { foldReactions, type ReactionEdge } from './reactions';

/**
 * INV-4 OR-set convergence (Art. IV, SC-005): concurrent offline add/remove of the same reaction
 * converge to a BYTE-IDENTICAL reaction set under add-wins observed-remove, order-independent.
 *
 * Model: a reaction add is a `reacted_to` edge with a unique tag (id). An observed-remove marks the
 * SPECIFIC observed edge ids removed (a tombstone). Two offline clients each start from a shared
 * baseline log and apply a random sequence of adds/removes; on sync, the merged log is the union of all
 * edges (an add is the same edge id on both; a remove is observed-remove of the ids that client saw).
 * The converged fold MUST be byte-identical on both clients regardless of merge order, and MUST match
 * add-wins observed-remove semantics (a concurrent add the remover never observed survives).
 */

interface Op {
  kind: 'add' | 'remove';
  reactor: string;
  emoji: string;
}

const REACTORS = ['a', 'b', 'c'];
const EMOJIS = ['👍', '🎉', '❤️'];

function randOp(rng: () => number): Op {
  return {
    kind: rng() < 0.5 ? 'add' : 'remove',
    reactor: REACTORS[Math.floor(rng() * REACTORS.length)]!,
    emoji: EMOJIS[Math.floor(rng() * EMOJIS.length)]!,
  };
}

/**
 * A simple deterministic PRNG so a failing trial is reproducible.
 */
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Apply ops on a client that STARTED from `baseline` (its observed view). Adds append a new globally
 * unique edge id. Removes are observed-removes: they mark removed every edge for (reactor, emoji) the
 * client currently SEES as live (the OR-set observed-remove tags). Returns this client's edge log
 * fragment (the baseline copy with its own mutations).
 */
function applyOnClient(baseline: ReactionEdge[], ops: Op[], idPrefix: string): ReactionEdge[] {
  const log: ReactionEdge[] = baseline.map((e) => ({ ...e }));
  let counter = 0;
  for (const op of ops) {
    if (op.kind === 'add') {
      // Only add if there is no currently-live element for (reactor, emoji) on this client (natural key).
      const live = log.some((e) => !e.removed && e.reactor === op.reactor && e.emoji === op.emoji);
      if (!live) log.push({ id: `${idPrefix}-${counter++}`, reactor: op.reactor, emoji: op.emoji, removed: false });
    } else {
      for (const e of log) {
        if (!e.removed && e.reactor === op.reactor && e.emoji === op.emoji) e.removed = true;
      }
    }
  }
  return log;
}

/**
 * Merge two client logs into the shared converged log. An edge id present on either client exists; it
 * is removed iff EITHER client observed-removed it (a tombstone propagates). New adds (distinct ids per
 * client) are unioned. This is the LWW-element-set / OR-set merge: removed is a monotone tombstone bit.
 */
function merge(clientA: ReactionEdge[], clientB: ReactionEdge[]): ReactionEdge[] {
  const byId = new Map<string, ReactionEdge>();
  for (const e of [...clientA, ...clientB]) {
    const existing = byId.get(e.id);
    if (!existing) byId.set(e.id, { ...e });
    else existing.removed = existing.removed || e.removed; // tombstone wins (monotone)
  }
  return [...byId.values()];
}

describe('INV-4: concurrent offline reaction add/remove converge byte-identically (SC-005)', () => {
  it('reaches an identical, order-independent converged set across randomized trials', () => {
    for (let trial = 0; trial < 100; trial++) {
      const rng = mulberry32(0xc0ffee + trial);
      // A shared baseline: some pre-existing reactions both clients observe.
      const baseline: ReactionEdge[] = [];
      const baseCount = Math.floor(rng() * 4);
      for (let i = 0; i < baseCount; i++) {
        const reactor = REACTORS[Math.floor(rng() * REACTORS.length)]!;
        const emoji = EMOJIS[Math.floor(rng() * EMOJIS.length)]!;
        if (!baseline.some((e) => e.reactor === reactor && e.emoji === emoji)) {
          baseline.push({ id: `base-${i}`, reactor, emoji, removed: false });
        }
      }
      const opsA = Array.from({ length: 1 + Math.floor(rng() * 6) }, () => randOp(rng));
      const opsB = Array.from({ length: 1 + Math.floor(rng() * 6) }, () => randOp(rng));

      const clientA = applyOnClient(baseline, opsA, `A${trial}`);
      const clientB = applyOnClient(baseline, opsB, `B${trial}`);

      // Merge order must not matter (commutative).
      const mergedAB = foldReactions(merge(clientA, clientB));
      const mergedBA = foldReactions(merge(clientB, clientA));

      // Byte-identical converged set on both replicas (SC-005).
      expect(JSON.stringify(mergedAB)).toBe(JSON.stringify(mergedBA));

      // Add-wins observed-remove: any add by a client that the OTHER client never observed survives.
      // Concretely, if client A ended with a live (reactor, emoji) created from an id B never saw, it
      // must be present in the merged set.
      for (const e of clientA) {
        const seenByB = clientB.some((be) => be.id === e.id);
        if (!e.removed && !seenByB) {
          expect(mergedAB.some((m) => m.reactor === e.reactor && m.emoji === e.emoji)).toBe(true);
        }
      }
    }
  });
});
