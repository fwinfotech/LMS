import { type Properties, SyncEngine as BaseSyncEngine } from '@repo/novaflow-api-client';

export type { CreateResult, SyncEngineOptions } from '@repo/novaflow-api-client';

/**
 * Mobile sync engine = the shared api-client {@link BaseSyncEngine} (offline-first writes,
 * OFFLINE-REPLAY) plus a Task convenience method. Backed on device by AsyncStorage; see
 * `../storage/async-storage`.
 */
export class SyncEngine extends BaseSyncEngine {
  createTask(properties: Properties) {
    return this.createNode({ type: 'Task', properties });
  }
}
