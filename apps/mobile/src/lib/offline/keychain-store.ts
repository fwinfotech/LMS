import type { KeyValueLike } from '../../auth/token-store';

/**
 * Keychain-backed `KeyValueLike` (slice 209). Backs the auth TokenStore so the session is encrypted at
 * rest and survives an app restart. Each logical key is a separate keychain entry namespaced by the
 * `service` option (react-native-keychain). DI over a minimal `KeychainLike` so the mapping logic is
 * unit-testable with a fake — the real `react-native-keychain` is injected in src/native/persistence.ts.
 */
export interface KeychainLike {
  setGenericPassword(
    username: string,
    password: string,
    options?: { service?: string },
  ): Promise<unknown>;
  getGenericPassword(options?: { service?: string }): Promise<false | { password: string }>;
  resetGenericPassword(options?: { service?: string }): Promise<boolean>;
}

const USERNAME = 'lumen';

export function createKeychainKeyValueStore(keychain: KeychainLike): KeyValueLike {
  return {
    getItem: async (key) => {
      const result = await keychain.getGenericPassword({ service: key });
      return result === false ? null : result.password;
    },
    setItem: async (key, value) => {
      await keychain.setGenericPassword(USERNAME, value, { service: key });
    },
    removeItem: async (key) => {
      await keychain.resetGenericPassword({ service: key });
    },
  };
}
