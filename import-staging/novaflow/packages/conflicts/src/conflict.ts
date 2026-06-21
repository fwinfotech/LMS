import type { ScalarWrite } from '@novaflow/crdt';

/** A competing scalar write enriched with authorship for the conflict card (PRD §6.7). */
export interface AttributedWrite<T> extends ScalarWrite<T> {
  author: string;
  device: string;
  at: string;
}

export interface Candidate<T> {
  value: T;
  author: string;
  device: string;
  at: string;
  clientId: string;
}

export interface Resolution<T> {
  value: T;
  resolvedBy: string;
  choice: 'mine' | 'theirs' | 'merge';
  at: string;
}

export interface ConflictCard<T = unknown> {
  id: string;
  workspaceId: string;
  nodeId: string;
  field: string;
  candidates: Candidate<T>[];
  owner: string;
  status: 'open' | 'resolved';
  createdAt: string;
  resolution?: Resolution<T>;
}

/** A rule decides whether competing writes are an unresolvable conflict (vs. auto-LWW). */
export type ConflictRule<T> = (candidates: readonly Candidate<T>[]) => boolean;

/** Default rule: 2+ distinct values is a conflict that must be surfaced, not silently merged. */
export const distinctValuesRule: ConflictRule<unknown> = (candidates) =>
  new Set(candidates.map((c) => JSON.stringify(c.value))).size > 1;

export const toCandidate = <T>(w: AttributedWrite<T>): Candidate<T> => ({
  value: w.value,
  author: w.author,
  device: w.device,
  at: w.at,
  clientId: w.clientId,
});
