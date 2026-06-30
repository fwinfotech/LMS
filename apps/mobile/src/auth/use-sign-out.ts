import { useCallback } from 'react';

import { useOfflineProgress } from '../offline/use-offline-progress';
import { useDownloads } from '../providers/DownloadProvider';
import { useAuth } from './AuthProvider';
import { signOutSession } from './session';

/**
 * Full sign-out (slice 210). Runs the fail-closed wipe (best-effort flush → wipe downloads → clear the
 * offline stores) via signOutSession, then `auth.logout()` clears the keychain session and returns to
 * the sign-in screen. signOutSession never throws, so logout always runs — tokens are always cleared.
 */
export function useSignOut(): () => Promise<void> {
  const auth = useAuth();
  const offline = useOfflineProgress();
  const downloads = useDownloads();

  return useCallback(async (): Promise<void> => {
    await signOutSession(
      {
        flushQueue: offline.flush,
        wipeDownloads: downloads.wipeAll,
        clearStores: offline.clear,
        clearTokens: async () => {
          /* auth.logout() below performs the keychain token clear */
        },
      },
      offline.pending,
    );
    await auth.logout();
  }, [auth, offline, downloads]);
}
