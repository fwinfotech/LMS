import { resolveScalar } from '@repo/crdt';
import { type Clock, ConflictError, NotFoundError, systemClock, uuidv7 } from '@repo/novaflow-shared-kernel';

import { type AttributedWrite, type ConflictCard, type ConflictRule, type Resolution, toCandidate } from './conflict';
import type { ConflictStore, StatusFilter } from './conflict-store';
import { InMemoryConflictStore } from './in-memory-conflict-store';

/** Where conflict resolutions are recorded (Art. V) — every resolution is auditable. */
export interface AuditPort {
  record(event: {
    workspaceId: string;
    action: string;
    target: string;
    payload: Record<string, unknown>;
  }): void | Promise<void>;
}

export interface ConflictServiceDeps {
  audit: AuditPort;
  /** Durable backing for the inbox. Defaults to an in-memory (single-instance) store. */
  store?: ConflictStore;
  clock?: Clock;
  idGen?: () => string;
}

export type DetectResult<T> =
  | { kind: 'resolved'; value: T | undefined }
  | { kind: 'conflict'; card: ConflictCard<T> };

/**
 * Conflict review (PRD §6.7). When a rule flags competing scalar writes as unresolvable,
 * exactly one durable Conflict Card is opened (deduped per workspace+node+field, FR-006) and surfaced
 * to the inbox — no conflict is silently dropped (FR-007). Otherwise writes auto-resolve via LWW.
 * Resolving a card records exactly one audit event (FR-005) and is idempotent: re-resolving a resolved
 * card returns the existing resolution without a second audit entry.
 *
 * Durability and the dedup/conditional-resolve guarantees live behind the {@link ConflictStore} port
 * (Art. X). The default in-memory store preserves single-instance behavior; the Postgres adapter makes
 * cards survive a restart and serializes concurrent resolves at the row level.
 */
export class ConflictService {
  private readonly store: ConflictStore;
  private readonly audit: AuditPort;
  private readonly clock: Clock;
  private readonly idGen: () => string;

  constructor(deps: ConflictServiceDeps) {
    this.store = deps.store ?? new InMemoryConflictStore();
    this.audit = deps.audit;
    this.clock = deps.clock ?? systemClock;
    this.idGen = deps.idGen ?? (() => uuidv7());
  }

  private now(): string {
    return this.clock.now().toISOString();
  }

  async detect<T>(
    workspaceId: string,
    nodeId: string,
    field: string,
    writes: readonly AttributedWrite<T>[],
    owner: string,
    rule: ConflictRule<T>,
  ): Promise<DetectResult<T>> {
    const candidates = writes.map(toCandidate);
    if (!rule(candidates)) {
      return { kind: 'resolved', value: resolveScalar(writes) };
    }

    const card: ConflictCard<T> = {
      id: this.idGen(),
      workspaceId,
      nodeId,
      field,
      candidates,
      owner,
      status: 'open',
      createdAt: this.now(),
    };
    // The store dedupes per (workspace, node, field): it returns the existing OPEN card (merging new
    // candidates) or creates this one (FR-006 / INV-CONFLICT-DEDUP).
    const stored = await this.store.upsertOpen(card);
    return { kind: 'conflict', card: stored };
  }

  get(workspaceId: string, cardId: string): Promise<ConflictCard | undefined> {
    return this.store.getInWorkspace(workspaceId, cardId);
  }

  /** Inbox listing for a workspace, filtered by status (FR-002/FR-003). */
  list(workspaceId: string, status: StatusFilter = 'open'): Promise<ConflictCard[]> {
    return this.store.listByWorkspace(workspaceId, status);
  }

  /** The open cards owned by a principal in a workspace (the Unified Inbox slice). */
  async inboxFor(workspaceId: string, owner: string): Promise<ConflictCard[]> {
    const open = await this.store.listByWorkspace(workspaceId, 'open');
    return open.filter((c) => c.owner === owner);
  }

  async resolve<T>(
    workspaceId: string,
    cardId: string,
    choice: 'mine' | 'theirs' | { merge: T },
    resolvedBy: string,
  ): Promise<ConflictCard<T>> {
    const card = (await this.store.getInWorkspace(workspaceId, cardId)) as ConflictCard<T> | undefined;
    if (!card) throw new NotFoundError(`Conflict card ${cardId} not found`, { cardId });
    // Idempotent re-resolve: a resolved card returns its existing resolution and writes NO second
    // audit entry (FR-005 / INV-RESOLVE-ONCE).
    if (card.status === 'resolved') return card;

    let value: T;
    let choiceLabel: 'mine' | 'theirs' | 'merge';
    if (choice === 'mine') {
      choiceLabel = 'mine';
      value = (card.candidates.find((c) => c.author === resolvedBy) ?? card.candidates[0]!).value;
    } else if (choice === 'theirs') {
      choiceLabel = 'theirs';
      value = (card.candidates.find((c) => c.author !== resolvedBy) ?? card.candidates.at(-1)!).value;
    } else {
      // A merge value may be outside the candidate set (merge can produce a new value): recorded
      // verbatim and audited (spec edge case).
      choiceLabel = 'merge';
      value = choice.merge;
    }

    const resolution: Resolution<T> = { value, resolvedBy, choice: choiceLabel, at: this.now() };
    // Conditional resolve: the store flips status ONLY if the card is still open, returning null when a
    // concurrent resolve already won. The winner is deterministic and audits exactly once.
    const resolved = await this.store.resolveIfOpen(workspaceId, cardId, resolution);
    if (!resolved) {
      const current = (await this.store.getInWorkspace(workspaceId, cardId)) as
        | ConflictCard<T>
        | undefined;
      if (current && current.status === 'resolved') return current;
      throw new ConflictError('Conflict already resolved', { cardId });
    }

    await this.audit.record({
      workspaceId: resolved.workspaceId,
      action: 'conflict.resolved',
      target: resolved.nodeId,
      payload: { cardId, field: resolved.field, choice: choiceLabel, value },
    });
    return resolved;
  }
}
