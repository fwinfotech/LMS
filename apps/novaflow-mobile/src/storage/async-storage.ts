import type { KeyValueStore } from '@repo/novaflow-api-client';

/**
 * The subset of React Native's AsyncStorage the offline queue needs. Injected (not imported from the
 * native module) so the store is testable in node — gotchas.md: RN has no localStorage/AsyncStorage
 * by default, so all durable state goes behind this port.
 */
export interface AsyncStorageLike {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  getAllKeys(): Promise<readonly string[]>;
}

/** A KeyValueStore (api-client port) backed by an AsyncStorage-shaped device store. */
export class AsyncStorageKeyValueStore implements KeyValueStore {
  constructor(private readonly storage: AsyncStorageLike) {}

  get(key: string): Promise<string | null> {
    return this.storage.getItem(key);
  }

  set(key: string, value: string): Promise<void> {
    return this.storage.setItem(key, value);
  }

  delete(key: string): Promise<void> {
    return this.storage.removeItem(key);
  }

  async keys(prefix?: string): Promise<string[]> {
    const all = await this.storage.getAllKeys();
    return prefix ? all.filter((k) => k.startsWith(prefix)) : [...all];
  }
}

/** In-memory AsyncStorageLike for tests and a no-persistence default. */
export class MemoryAsyncStorage implements AsyncStorageLike {
  private readonly map = new Map<string, string>();

  getItem(key: string): Promise<string | null> {
    return Promise.resolve(this.map.has(key) ? this.map.get(key)! : null);
  }

  setItem(key: string, value: string): Promise<void> {
    this.map.set(key, value);
    return Promise.resolve();
  }

  removeItem(key: string): Promise<void> {
    this.map.delete(key);
    return Promise.resolve();
  }

  getAllKeys(): Promise<readonly string[]> {
    return Promise.resolve([...this.map.keys()]);
  }
}
