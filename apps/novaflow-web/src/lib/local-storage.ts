import type { KeyValueStore } from '@repo/novaflow-api-client';

/** The subset of the Web Storage API the offline queue needs. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  readonly length: number;
  key(index: number): string | null;
}

/** A KeyValueStore (api-client port) backed by Web Storage (localStorage), for the offline queue. */
export class LocalStorageKeyValueStore implements KeyValueStore {
  constructor(private readonly storage: StorageLike) {}

  get(key: string): Promise<string | null> {
    return Promise.resolve(this.storage.getItem(key));
  }

  set(key: string, value: string): Promise<void> {
    this.storage.setItem(key, value);
    return Promise.resolve();
  }

  delete(key: string): Promise<void> {
    this.storage.removeItem(key);
    return Promise.resolve();
  }

  keys(prefix?: string): Promise<string[]> {
    const out: string[] = [];
    for (let i = 0; i < this.storage.length; i += 1) {
      const k = this.storage.key(i);
      if (k !== null && (!prefix || k.startsWith(prefix))) out.push(k);
    }
    return Promise.resolve(out);
  }
}

/** localStorage when available (browser), else null (node test env / SSR). */
export function browserLocalStorage(): StorageLike | null {
  const ls = (globalThis as { localStorage?: StorageLike }).localStorage;
  return ls ?? null;
}
