import type { PendingCompletion } from './sync';

/**
 * Persistence port for the offline queue (032). Production binds this to AsyncStorage; tests and the
 * default use an in-memory implementation. Kept tiny and async so the queue survives app restarts.
 */
export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  /** Remove a single key. Optional for back-compat with 032 callers; used by the 050 sign-out wipe. */
  removeItem?(key: string): Promise<void>;
}

const QUEUE_KEY = 'lumen.offline.completions';

export const loadQueue = async (store: KeyValueStore): Promise<PendingCompletion[]> => {
  const raw = await store.getItem(QUEUE_KEY);
  if (raw === null) return [];
  try {
    const parsed = JSON.parse(raw) as PendingCompletion[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export const saveQueue = (
  store: KeyValueStore,
  queue: readonly PendingCompletion[],
): Promise<void> => store.setItem(QUEUE_KEY, JSON.stringify(queue));

/** Default in-memory store (no native dependency). Replace with AsyncStorage on device. */
export const createMemoryStore = (): KeyValueStore => {
  const map = new Map<string, string>();
  return {
    getItem: async (k) => map.get(k) ?? null,
    setItem: async (k, v) => {
      map.set(k, v);
    },
    removeItem: async (k) => {
      map.delete(k);
    },
  };
};
