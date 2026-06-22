import { describe, expect, it } from 'vitest';

import { LocalStorageKeyValueStore, type StorageLike } from './local-storage';

/** A minimal in-memory Web Storage stand-in. */
function fakeStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i] ?? null,
  };
}

describe('LocalStorageKeyValueStore', () => {
  it('round-trips and lists keys by prefix', async () => {
    const kv = new LocalStorageKeyValueStore(fakeStorage());
    await kv.set('novaflow:mq:1', 'a');
    await kv.set('novaflow:mq:2', 'b');
    await kv.set('other', 'c');
    expect(await kv.get('novaflow:mq:1')).toBe('a');
    expect((await kv.keys('novaflow:mq:')).sort()).toEqual(['novaflow:mq:1', 'novaflow:mq:2']);
    await kv.delete('novaflow:mq:1');
    expect(await kv.get('novaflow:mq:1')).toBeNull();
    expect((await kv.keys()).sort()).toEqual(['novaflow:mq:2', 'other']);
  });
});
