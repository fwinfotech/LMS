import { describe, expect, it } from 'vitest';

import type { PendingCompletion, ReplayOutcome } from '../offline/sync';
import { authReducer, initialAuthState } from './auth-machine';
import { loadInitialAuth, signOutSession, type SignOutSessionPorts } from './session';
import { createKeyValueTokenStore, type KeyValueLike } from './token-store';

function mapKv(): KeyValueLike {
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
 * Session safety invariants. SESSION-PERSIST keeps a signed-in user signed in across a restart;
 * SIGNOUT-WIPE guarantees a handed-off device retains nothing — tokens are cleared LAST and
 * unconditionally, even when the content wipe fails.
 */
describe('session invariants', () => {
  it('SESSION-PERSIST: a saved session is restored on a fresh start', async () => {
    const kv = mapKv();
    await createKeyValueTokenStore(kv).save({ accessToken: 'a', refreshToken: 'r' });

    // Simulate a restart: a brand-new store instance over the same backing storage.
    const restored = await loadInitialAuth(createKeyValueTokenStore(kv));
    const state = authReducer(initialAuthState, restored);

    expect(state.status).toBe('authenticated');
    expect(state.accessToken).toBe('a');
  });

  it('SESSION-PERSIST: no persisted session restores as unauthenticated', async () => {
    const state = authReducer(
      initialAuthState,
      await loadInitialAuth(createKeyValueTokenStore(mapKv())),
    );
    expect(state.status).toBe('unauthenticated');
  });

  it('SIGNOUT-WIPE: flush → wipe → clearStores → clearTokens, with tokens cleared last', async () => {
    const order: string[] = [];
    const ports: SignOutSessionPorts = {
      flushQueue: async (): Promise<ReplayOutcome> => {
        order.push('flush');
        return { remaining: [], synced: 1 };
      },
      wipeDownloads: async () => {
        order.push('wipe');
        return 10;
      },
      clearStores: async () => {
        order.push('clearStores');
      },
      clearTokens: async () => {
        order.push('clearTokens');
      },
    };
    const queue: PendingCompletion[] = [{ courseId: 'c', lessonId: 'l', capturedAt: 1 }];

    await signOutSession(ports, queue);

    expect(order).toEqual(['flush', 'wipe', 'clearStores', 'clearTokens']);
  });

  it('SIGNOUT-WIPE: tokens are cleared even when the content wipe throws (fail-closed)', async () => {
    let tokensCleared = false;
    const ports: SignOutSessionPorts = {
      flushQueue: async () => ({ remaining: [], synced: 0 }),
      wipeDownloads: async () => {
        throw new Error('fs failure');
      },
      clearStores: async () => {
        throw new Error('store failure');
      },
      clearTokens: async () => {
        tokensCleared = true;
      },
    };

    await signOutSession(ports, []);

    expect(tokensCleared).toBe(true);
  });
});
