import { describe, expect, it } from 'vitest';

import { createKeychainKeyValueStore, type KeychainLike } from './keychain-store';

function fakeKeychain(): KeychainLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    setGenericPassword: async (_username, password, options) => {
      store.set(options?.service ?? 'default', password);
      return true;
    },
    getGenericPassword: async (options) => {
      const value = store.get(options?.service ?? 'default');
      return value === undefined ? false : { password: value };
    },
    resetGenericPassword: async (options) => store.delete(options?.service ?? 'default'),
  };
}

describe('createKeychainKeyValueStore', () => {
  it('round-trips a value under its key (keychain service)', async () => {
    const kc = fakeKeychain();
    const kv = createKeychainKeyValueStore(kc);
    expect(await kv.getItem('k')).toBeNull();
    await kv.setItem('k', 'v');
    expect(await kv.getItem('k')).toBe('v');
    expect(kc.store.get('k')).toBe('v');
  });

  it('removeItem deletes the entry', async () => {
    const kv = createKeychainKeyValueStore(fakeKeychain());
    await kv.setItem('k', 'v');
    await kv.removeItem('k');
    expect(await kv.getItem('k')).toBeNull();
  });

  it('keys are isolated by service', async () => {
    const kv = createKeychainKeyValueStore(fakeKeychain());
    await kv.setItem('a', '1');
    await kv.setItem('b', '2');
    expect(await kv.getItem('a')).toBe('1');
    expect(await kv.getItem('b')).toBe('2');
  });
});
