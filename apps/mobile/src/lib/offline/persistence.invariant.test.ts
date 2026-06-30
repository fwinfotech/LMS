import { describe, expect, it } from 'vitest';

import { createKeyValueTokenStore } from '../../auth/token-store';
import { loadQueue, saveQueue } from '../../offline/store';
import { type AsyncStorageLike, createAsyncStorageStore } from './async-storage-store';
import { createKeychainKeyValueStore, type KeychainLike } from './keychain-store';

function fakeKeychain(): KeychainLike {
  const store = new Map<string, string>();
  return {
    setGenericPassword: async (_u, password, options) => {
      store.set(options?.service ?? 'default', password);
      return true;
    },
    getGenericPassword: async (options) => {
      const v = store.get(options?.service ?? 'default');
      return v === undefined ? false : { password: v };
    },
    resetGenericPassword: async (options) => store.delete(options?.service ?? 'default'),
  };
}

function fakeAsyncStorage(): AsyncStorageLike {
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
}

/**
 * PERSISTENCE-ROUNDTRIP: the native-backed stores must survive an app restart. We model a restart as a
 * brand-new store instance constructed over the SAME backing (keychain / AsyncStorage), and assert the
 * previously-written data loads back. This is what makes "stay signed in" and "downloads/queue persist"
 * real once the native modules are wired in src/native/persistence.ts.
 */
describe('native persistence invariants', () => {
  it('PERSISTENCE-ROUNDTRIP: a keychain-backed session is restored after a restart', async () => {
    const keychain = fakeKeychain();
    await createKeyValueTokenStore(createKeychainKeyValueStore(keychain)).save({
      accessToken: 'a',
      refreshToken: 'r',
    });

    const restored = await createKeyValueTokenStore(createKeychainKeyValueStore(keychain)).load();

    expect(restored).toEqual({ accessToken: 'a', refreshToken: 'r' });
  });

  it('PERSISTENCE-ROUNDTRIP: an AsyncStorage-backed offline queue is restored after a restart', async () => {
    const storage = fakeAsyncStorage();
    await saveQueue(createAsyncStorageStore(storage), [
      { courseId: 'c', lessonId: 'l', capturedAt: 1 },
    ]);

    const reloaded = await loadQueue(createAsyncStorageStore(storage));

    expect(reloaded).toEqual([{ courseId: 'c', lessonId: 'l', capturedAt: 1 }]);
  });
});
