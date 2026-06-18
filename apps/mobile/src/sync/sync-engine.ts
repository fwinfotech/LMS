import {
  clientSender,
  type CreateNodeInput,
  type FlushResult,
  type IdGenerator,
  type KeyValueStore,
  MemoryKeyValueStore,
  type NovaFlowClient,
  OfflineMutationQueue,
  type Properties,
  uuidGenerator,
} from '@novaflow/api-client';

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
 * Offline-first sync engine for the mobile app. Writes mint a client-side id that is BOTH the node's
 * id and its Idempotency-Key, persisted through a KeyValueStore (AsyncStorage on device). On
 * reconnect, queued writes replay; the shared key makes replay exactly-once even after a dropped ack
 * — see the OFFLINE-REPLAY invariant. The queue survives app restarts (state lives in the store).
 */
export class SyncEngine {
  private readonly queue: OfflineMutationQueue;
  private readonly genId: IdGenerator;
  private online: boolean;

  constructor(
    private readonly client: NovaFlowClient,
    options: SyncEngineOptions = {},
  ) {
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

  /** Create a Task. Returns the client-minted id immediately (optimistic), queued if offline. */
  async createTask(properties: Properties): Promise<CreateResult> {
    const id = this.genId();
    const input: CreateNodeInput = { type: 'Task', id, properties };
    await this.queue.enqueue(id, { kind: 'createNode', input });
    if (this.online) await this.flush();
    return { id, synced: this.online && (await this.queue.size()) === 0 };
  }

  /** Replay all queued mutations. Safe to call repeatedly (idempotent per mutation). */
  flush(): Promise<FlushResult> {
    return this.queue.flush();
  }

  /** Update connectivity. Coming online flushes the queue. */
  async setOnline(online: boolean): Promise<void> {
    this.online = online;
    if (online) await this.flush();
  }
}
