/**
 * KeyValueStore port for durable client state (the offline mutation queue persists here).
 * The web app backs it with localStorage; React Native with AsyncStorage; tests and the default
 * use the in-memory implementation. Keeping it a port is what lets the offline queue be tested
 * deterministically in the node env (gotchas.md: RN has no localStorage by default).
 */
export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  /** All keys, optionally restricted to those starting with `prefix`. */
  keys(prefix?: string): Promise<string[]>;
}

export class MemoryKeyValueStore implements KeyValueStore {
  private readonly map = new Map<string, string>();

  get(key: string): Promise<string | null> {
    return Promise.resolve(this.map.has(key) ? this.map.get(key)! : null);
  }

  set(key: string, value: string): Promise<void> {
    this.map.set(key, value);
    return Promise.resolve();
  }

  delete(key: string): Promise<void> {
    this.map.delete(key);
    return Promise.resolve();
  }

  keys(prefix?: string): Promise<string[]> {
    const all = [...this.map.keys()];
    return Promise.resolve(prefix ? all.filter((k) => k.startsWith(prefix)) : all);
  }
}
