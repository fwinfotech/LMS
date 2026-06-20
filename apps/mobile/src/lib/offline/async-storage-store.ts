/**
 * AsyncStorage-backed `KeyValueStore` (050). The production binding that finally replaces 032's
 * `createMemoryStore` so the offline completion queue (`lumen.offline.completions`) and the download index
 * (`lumen.offline.downloads`) actually survive an app restart (FR-007).
 *
 * To keep the pure logic runnable in CI without the native module, this adapts an injected AsyncStorage-like
 * object (`getItem`/`setItem`/`removeItem`) rather than importing `@react-native-async-storage/async-storage`
 * directly; `App.tsx` injects the real module on device. Tests pass a simple mock.
 */
import type { KeyValueStore } from '../../offline/store';

/** The minimal surface of `@react-native-async-storage/async-storage` this adapter needs. */
export interface AsyncStorageLike {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export const createAsyncStorageStore = (storage: AsyncStorageLike): KeyValueStore => ({
  getItem: (key) => storage.getItem(key),
  setItem: (key, value) => storage.setItem(key, value),
  removeItem: (key) => storage.removeItem(key),
});
