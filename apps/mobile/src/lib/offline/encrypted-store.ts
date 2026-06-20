/**
 * At-rest protected key-value store (050, Art. V/VI). On device this binds to react-native-keychain so the
 * offline queue + download index are not readable by other apps/users of the device; in tests an in-memory
 * fake is used. Implements 032's `KeyValueStore` so it can directly back the offline queue + index, and
 * adds `clearAll()` for the sign-out wipe (FR-013/INV-7).
 */
import type { KeyValueStore } from '../../offline/store';

export interface EncryptedStore extends KeyValueStore {
  removeItem(key: string): Promise<void>;
  /** Wipe every protected key — used on sign-out so nothing learner-identifying remains at rest (INV-7). */
  clearAll(): Promise<void>;
  /** The keys currently held (test/inspection only). */
  keys(): Promise<string[]>;
}

/** In-memory EncryptedStore fake. No native dependency — used as the default and in unit tests. */
export const createMemoryEncryptedStore = (): EncryptedStore => {
  const map = new Map<string, string>();
  return {
    getItem: async (k) => map.get(k) ?? null,
    setItem: async (k, v) => {
      map.set(k, v);
    },
    removeItem: async (k) => {
      map.delete(k);
    },
    clearAll: async () => {
      map.clear();
    },
    keys: async () => [...map.keys()],
  };
};
