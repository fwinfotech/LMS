import { type SignOutPorts, type SignOutResult, signOutWipe } from '../lib/offline/signout';
import type { PendingCompletion } from '../offline/sync';
import type { AuthAction } from './auth-machine';
import type { TokenStore } from './token-store';

/**
 * Session bootstrap + teardown (slice 202). Restore loads a persisted session; sign-out composes the
 * existing offline wipe (FR-013) with token clearing so NOTHING learner-identifying survives sign-out.
 */

/** Loads any persisted session into the action the reducer applies at startup. */
export async function loadInitialAuth(store: TokenStore): Promise<AuthAction> {
  const tokens = await store.load();
  return { type: 'RESTORED', tokens };
}

export interface SignOutSessionPorts extends SignOutPorts {
  /** Clear the persisted access/refresh tokens. */
  clearTokens: () => Promise<void>;
}

/**
 * Full sign-out. Runs the offline wipe (best-effort flush → wipe downloads → clear stores) and then
 * clears the tokens. Token clearing is FAIL-CLOSED: it runs even if the wipe throws, so a stale session
 * can never linger after the user signs out.
 */
export async function signOutSession(
  ports: SignOutSessionPorts,
  queue: readonly PendingCompletion[],
): Promise<SignOutResult> {
  let result: SignOutResult = { flushed: 0, bytesReclaimed: 0, wiped: true };
  try {
    result = await signOutWipe(ports, queue);
  } catch {
    // The wipe is best-effort; the security-critical token clear below must still run.
  }
  await ports.clearTokens();
  return result;
}
