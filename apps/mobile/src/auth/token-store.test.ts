import { describe, expect, it } from 'vitest';

import { createKeyValueTokenStore, createMemoryTokenStore, type KeyValueLike } from './token-store';

/** A Map-backed KeyValueLike (stands in for AsyncStorage / the keychain EncryptedStore). */
function mapKv(): KeyValueLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: async (k) => map.get(k) ?? null,
    setItem: async (k, v) => {
      map.set(k, v);
    },
    removeItem: async (k) => {
      map.delete(k);
    },
  };
}

describe('memory token store', () => {
  it('saves, loads and clears', async () => {
    const store = createMemoryTokenStore();
    expect(await store.load()).toBeNull();
    await store.save({ accessToken: 'a', refreshToken: 'r' });
    expect(await store.load()).toEqual({ accessToken: 'a', refreshToken: 'r' });
    await store.clear();
    expect(await store.load()).toBeNull();
  });
});

describe('key-value token store', () => {
  it('round-trips tokens through the backing store', async () => {
    const kv = mapKv();
    const store = createKeyValueTokenStore(kv);
    await store.save({ accessToken: 'a', refreshToken: 'r' });
    expect(await store.load()).toEqual({ accessToken: 'a', refreshToken: 'r' });
  });

  it('normalizes a missing refresh token to null', async () => {
    const kv = mapKv();
    const store = createKeyValueTokenStore(kv);
    await store.save({ accessToken: 'a', refreshToken: null });
    expect(await store.load()).toEqual({ accessToken: 'a', refreshToken: null });
  });

  it('returns null for corrupt or incomplete persisted JSON', async () => {
    const kv = mapKv();
    kv.map.set('lumen.auth.tokens', '{not json');
    expect(await createKeyValueTokenStore(kv).load()).toBeNull();
    kv.map.set('lumen.auth.tokens', JSON.stringify({ refreshToken: 'r' })); // no accessToken
    expect(await createKeyValueTokenStore(kv).load()).toBeNull();
  });

  it('clear removes the persisted blob', async () => {
    const kv = mapKv();
    const store = createKeyValueTokenStore(kv);
    await store.save({ accessToken: 'a', refreshToken: 'r' });
    await store.clear();
    expect(kv.map.size).toBe(0);
    expect(await store.load()).toBeNull();
  });
});
