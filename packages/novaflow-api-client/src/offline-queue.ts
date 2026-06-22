import type { NovaFlowClient } from './client';
import { type ApiError, isApiError } from './errors';
import type { KeyValueStore } from './storage';
import type { CreateEdgeInput, CreateNodeInput } from './types';

/**
 * Offline mutation queue (frontend constitution Art. 4). Unsafe writes made while offline are
 * persisted and replayed on reconnect. Two things guarantee exactly-once:
 *   1. enqueue dedups by `key` — the same logical mutation is never stored twice.
 *   2. each mutation carries its `key` as the Idempotency-Key, so even a replay after a *dropped
 *      ack* (write applied server-side but the client never saw the 2xx) produces ONE effect.
 * The `key` is the natural id of the intent (e.g. a client-minted node id), so it's stable across
 * app restarts and reconnects.
 */
export type MutationSpec =
  | { kind: 'createNode'; input: CreateNodeInput }
  | { kind: 'createEdge'; input: CreateEdgeInput }
  | { kind: 'commitOp'; docId: string; op: string; clientId: string };

export interface QueuedMutation {
  key: string;
  spec: MutationSpec;
  createdAt: string;
  attempts: number;
}

/** ok → applied (delete); retry → transient failure (keep); drop → permanent failure (delete + report). */
export type SendOutcome = 'ok' | 'retry' | 'drop';

export interface MutationSender {
  send(m: QueuedMutation): Promise<SendOutcome>;
}

export interface FlushResult {
  sent: number;
  retained: number;
  dropped: QueuedMutation[];
}

const DEFAULT_PREFIX = 'novaflow:mq:';

export interface OfflineQueueOptions {
  prefix?: string;
  now?: () => string;
}

export class OfflineMutationQueue {
  private readonly store: KeyValueStore;
  private readonly sender: MutationSender;
  private readonly prefix: string;
  private readonly now: () => string;
  private flushing = false;

  constructor(store: KeyValueStore, sender: MutationSender, options: OfflineQueueOptions = {}) {
    this.store = store;
    this.sender = sender;
    this.prefix = options.prefix ?? DEFAULT_PREFIX;
    this.now = options.now ?? (() => new Date().toISOString());
  }

  private storeKey(key: string): string {
    return this.prefix + key;
  }

  /** Enqueue a mutation. Idempotent on `key`: a duplicate enqueue is a no-op (returns false). */
  async enqueue(key: string, spec: MutationSpec): Promise<boolean> {
    const sk = this.storeKey(key);
    if ((await this.store.get(sk)) !== null) return false;
    const m: QueuedMutation = { key, spec, createdAt: this.now(), attempts: 0 };
    await this.store.set(sk, JSON.stringify(m));
    return true;
  }

  async pending(): Promise<QueuedMutation[]> {
    const keys = await this.store.keys(this.prefix);
    const out: QueuedMutation[] = [];
    for (const k of keys) {
      const raw = await this.store.get(k);
      if (raw) out.push(JSON.parse(raw) as QueuedMutation);
    }
    // Stable replay order: oldest first, then by key as a tiebreak.
    out.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.key < b.key ? -1 : 1));
    return out;
  }

  size(): Promise<number> {
    return this.store.keys(this.prefix).then((k) => k.length);
  }

  /**
   * Replay all pending mutations. Re-entrant-safe (a concurrent flush is a no-op). Transient
   * failures are retained for the next flush; permanent failures are dropped and reported.
   */
  async flush(): Promise<FlushResult> {
    if (this.flushing) return { sent: 0, retained: 0, dropped: [] };
    this.flushing = true;
    try {
      const result: FlushResult = { sent: 0, retained: 0, dropped: [] };
      for (const m of await this.pending()) {
        const attempted: QueuedMutation = { ...m, attempts: m.attempts + 1 };
        let outcome: SendOutcome;
        try {
          outcome = await this.sender.send(attempted);
        } catch {
          outcome = 'retry';
        }
        if (outcome === 'ok') {
          await this.store.delete(this.storeKey(m.key));
          result.sent += 1;
        } else if (outcome === 'drop') {
          await this.store.delete(this.storeKey(m.key));
          result.dropped.push(attempted);
        } else {
          await this.store.set(this.storeKey(m.key), JSON.stringify(attempted));
          result.retained += 1;
        }
      }
      return result;
    } finally {
      this.flushing = false;
    }
  }
}

/** Classify an ApiError into a queue outcome: transient errors retry, permanent ones drop. */
export function outcomeForError(err: ApiError): SendOutcome {
  switch (err.code) {
    case 'NETWORK_ERROR':
    case 'RATE_LIMITED':
    case 'QUOTA_EXCEEDED':
    case 'INTERNAL':
    case 'CONFLICT': // idempotency claim in-progress — safe to retry
      return 'retry';
    default:
      return 'drop'; // VALIDATION_FAILED, FORBIDDEN, NOT_FOUND, PARSE_ERROR, UNAUTHORIZED…
  }
}

/**
 * A MutationSender that replays queued mutations through the typed client, keyed for exactly-once.
 * `onDrop` is invoked when a mutation fails permanently (so a UI can surface the rejection — FR-012);
 * it never changes the exactly-once guarantee, which only ever drops non-retryable failures.
 */
export function clientSender(
  client: NovaFlowClient,
  onDrop?: (key: string, err: ApiError) => void,
): MutationSender {
  return {
    async send(m: QueuedMutation): Promise<SendOutcome> {
      try {
        switch (m.spec.kind) {
          case 'createNode':
            await client.createNode(m.spec.input, { idempotencyKey: m.key });
            return 'ok';
          case 'createEdge':
            await client.createEdge(m.spec.input, { idempotencyKey: m.key });
            return 'ok';
          case 'commitOp':
            await client.commitOp(m.spec.docId, m.spec.op, m.spec.clientId, { idempotencyKey: m.key });
            return 'ok';
        }
      } catch (err) {
        if (isApiError(err)) {
          const outcome = outcomeForError(err);
          if (outcome === 'drop') onDrop?.(m.key, err);
          return outcome;
        }
        return 'retry';
      }
    },
  };
}
