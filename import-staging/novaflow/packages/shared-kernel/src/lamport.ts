/**
 * Lamport clock + LWW register resolution (PRD §5.3). Scalar node/edge metadata
 * (status, assignee, due) is last-write-wins by Lamport timestamp, tie-broken by client id
 * (the server-seq tiebreak is applied at the storage layer in @novaflow/crdt). This file
 * holds the pure, order-independent resolution that CRDT scalars depend on.
 */
export interface LamportTimestamp {
  readonly lamport: number;
  readonly clientId: string;
}

export class LamportClock {
  private counter: number;

  constructor(
    private readonly clientId: string,
    start = 0,
  ) {
    this.counter = start;
  }

  /** Advance and stamp a new local event. */
  tick(): LamportTimestamp {
    this.counter += 1;
    return { lamport: this.counter, clientId: this.clientId };
  }

  /** Merge a remote clock value (causal update). */
  observe(remote: number): void {
    this.counter = Math.max(this.counter, remote);
  }

  get value(): number {
    return this.counter;
  }
}

/** Total order over timestamps: higher lamport wins; ties broken by client id. */
export function compareLamport(a: LamportTimestamp, b: LamportTimestamp): number {
  if (a.lamport !== b.lamport) return a.lamport < b.lamport ? -1 : 1;
  if (a.clientId !== b.clientId) return a.clientId < b.clientId ? -1 : 1;
  return 0;
}

export interface LwwWrite<T> {
  readonly value: T;
  readonly ts: LamportTimestamp;
}

/**
 * Resolve a set of concurrent writes to a single value, deterministically and
 * independent of arrival order (the CRDT convergence property for scalars).
 */
export function resolveLww<T>(writes: readonly LwwWrite<T>[]): T | undefined {
  if (writes.length === 0) return undefined;
  let best = writes[0]!;
  for (let i = 1; i < writes.length; i += 1) {
    const w = writes[i]!;
    if (compareLamport(w.ts, best.ts) > 0) best = w;
  }
  return best.value;
}
