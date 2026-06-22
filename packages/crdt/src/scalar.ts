/**
 * Scalar register CRDT (PRD §5.3): node/edge scalar metadata (status, assignee, due) is
 * last-write-wins by Lamport timestamp, with server-seq as the tiebreak, and client id as a
 * final deterministic tiebreak. Pure and order-independent — two replicas converge.
 */
export interface ScalarWrite<T> {
  value: T;
  lamport: number;
  serverSeq: number;
  clientId: string;
}

export function compareScalar<T>(a: ScalarWrite<T>, b: ScalarWrite<T>): number {
  if (a.lamport !== b.lamport) return a.lamport < b.lamport ? -1 : 1;
  if (a.serverSeq !== b.serverSeq) return a.serverSeq < b.serverSeq ? -1 : 1;
  if (a.clientId !== b.clientId) return a.clientId < b.clientId ? -1 : 1;
  return 0;
}

export function resolveScalar<T>(writes: readonly ScalarWrite<T>[]): T | undefined {
  if (writes.length === 0) return undefined;
  let best = writes[0]!;
  for (let i = 1; i < writes.length; i += 1) {
    const w = writes[i]!;
    if (compareScalar(w, best) > 0) best = w;
  }
  return best.value;
}
