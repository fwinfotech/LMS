/**
 * Token persistence (slice 202). The access + refresh tokens are held behind a tiny async port so the
 * session survives an app restart. The in-memory store is the default (and test) implementation; on
 * device the app backs it with the keychain-backed EncryptedStore (lib/offline/encrypted-store.ts),
 * which keeps tokens encrypted at rest and unreadable by other apps. Tokens are one JSON blob so
 * save/clear are atomic.
 */
export interface SessionTokens {
  accessToken: string;
  /** Refresh token, when the login response provided one. */
  refreshToken: string | null;
}

export interface TokenStore {
  load(): Promise<SessionTokens | null>;
  save(tokens: SessionTokens): Promise<void>;
  clear(): Promise<void>;
}

/** Minimal async key-value surface (satisfied by the in-memory store and the keychain EncryptedStore). */
export interface KeyValueLike {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

const TOKENS_KEY = 'lumen.auth.tokens';

/** Backs a TokenStore with any async key-value store (in-memory default, or the keychain store on device). */
export function createKeyValueTokenStore(kv: KeyValueLike): TokenStore {
  return {
    load: async () => {
      const raw = await kv.getItem(TOKENS_KEY);
      if (raw === null) return null;
      try {
        const parsed = JSON.parse(raw) as Partial<SessionTokens>;
        if (typeof parsed.accessToken !== 'string' || parsed.accessToken.length === 0) return null;
        return {
          accessToken: parsed.accessToken,
          refreshToken: typeof parsed.refreshToken === 'string' ? parsed.refreshToken : null,
        };
      } catch {
        return null;
      }
    },
    save: (tokens) => kv.setItem(TOKENS_KEY, JSON.stringify(tokens)),
    clear: () => kv.removeItem(TOKENS_KEY),
  };
}

/** In-memory TokenStore (default; no native dependency). */
export function createMemoryTokenStore(initial: SessionTokens | null = null): TokenStore {
  let tokens = initial;
  return {
    load: async () => tokens,
    save: async (t) => {
      tokens = t;
    },
    clear: async () => {
      tokens = null;
    },
  };
}
