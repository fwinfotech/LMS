import type { NovaFlowClient } from './client';
import { type IdGenerator, uuidGenerator } from './ids';
import { clientSender, type FlushResult, OfflineMutationQueue, type QueuedMutation } from './offline-queue';
import { type KeyValueStore, MemoryKeyValueStore } from './storage';
import type { CreateEdgeInput, CreateNodeInput, Properties } from './types';

export interface SyncEngineOptions {
  store?: KeyValueStore;
  idGenerator?: IdGenerator;
  now?: () => string;
  online?: boolean;
}

export interface CreateResult {
  id: string;
  /** true when the write reached the server; false when it's queued offline. */
  synced: boolean;
}

/**
 * Offline-first write engine shared by web and mobile (frontend constitution Art. 4). Wraps the
 * api-client OfflineMutationQueue: writes mint a client-side id that is BOTH the resource id and the
 * Idempotency-Key, persisted through a KeyValueStore (localStorage on web, AsyncStorage on RN). On
 * reconnect, queued writes replay; the shared key makes replay exactly-once even after a dropped ack
 * (OFFLINE-REPLAY). State survives restarts (it lives in the store). Subscribe for UI reactivity.
 */
export class SyncEngine {
  private readonly queue: OfflineMutationQueue;
  private readonly genId: IdGenerator;
  private online: boolean;
  private readonly listeners = new Set<() => void>();

  constructor(client: NovaFlowClient, options: SyncEngineOptions = {}) {
    this.queue = new OfflineMutationQueue(
      options.store ?? new MemoryKeyValueStore(),
      clientSender(client),
      options.now ? { now: options.now } : {},
    );
    this.genId = options.idGenerator ?? uuidGenerator;
    this.online = options.online ?? true;
  }

  isOnline(): boolean {
    return this.online;
  }

  pending(): Promise<number> {
    return this.queue.size();
  }

  /** The queued (not-yet-synced) mutations — used to render optimistic state offline. */
  pendingMutations(): Promise<QueuedMutation[]> {
    return this.queue.pending();
  }

  /** Subscribe to engine changes (pending count / online state). Returns an unsubscribe fn. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }

  /** Queue a node create. The client-minted id is returned immediately (optimistic). */
  async createNode(input: Omit<CreateNodeInput, 'id'> & { id?: string; properties?: Properties }): Promise<CreateResult> {
    const id = input.id ?? this.genId();
    await this.queue.enqueue(id, { kind: 'createNode', input: { ...input, id } });
    this.emit();
    if (this.online) await this.flush();
    return { id, synced: this.online && (await this.queue.size()) === 0 };
  }

  /** Queue an edge create. */
  async createEdge(input: CreateEdgeInput): Promise<{ key: string; synced: boolean }> {
    const key = this.genId();
    await this.queue.enqueue(key, { kind: 'createEdge', input });
    this.emit();
    if (this.online) await this.flush();
    return { key, synced: this.online && (await this.queue.size()) === 0 };
  }

  /** Replay queued mutations. Safe to call repeatedly (idempotent per mutation). */
  async flush(): Promise<FlushResult> {
    const result = await this.queue.flush();
    this.emit();
    return result;
  }

  /** Update connectivity; coming online flushes the queue. */
  async setOnline(online: boolean): Promise<void> {
    this.online = online;
    this.emit();
    if (online) await this.flush();
  }
}
