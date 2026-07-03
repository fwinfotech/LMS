import { QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode, useEffect, useRef } from 'react';
import { I18nextProvider } from 'react-i18next';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AuthProvider } from './context/auth-context';
import {
  type AuthAccount,
  type AuthMembership,
  clearSession,
  setSession,
} from './context/session-store';
import i18n from './i18n';
import { apiBaseUrl } from './lib/app-config';
import { createQueryClient } from './lib/query-client';
import { RootNavigator } from './navigation/root-navigator';

/**
 * Fold-in barrel (mobile fold M3 + auth bridge). The VideoMeet (conferencing) mobile surface, mounted
 * into the unified Lumen shell's Meetings tab. Provides conferencing's OWN i18n + QueryClient +
 * AuthProvider + SafeAreaProvider, but reuses the HOST NavigationContainer — RN forbids nested
 * containers, and RootNavigator is a navigator (not a container), so it nests cleanly under the tab.
 *
 * Type-checked here under conferencing-mobile's own tsconfig; apps/mobile consumes it via a Metro
 * resolveRequest alias ('conferencing-mobile-foldin') + an ambient shim.
 */
const queryClient = createQueryClient();

interface MeResponse {
  account: AuthAccount;
  membership?: AuthMembership | null;
}

function extractMe(body: unknown): MeResponse | null {
  const root =
    body !== null && typeof body === 'object' && 'data' in body
      ? (body as { data: unknown }).data
      : body;
  if (root === null || typeof root !== 'object' || !('account' in root)) return null;
  return root as MeResponse;
}

/**
 * Auth bridge (RN analog of the web conferencing bridge). Seed the conferencing session from an LMS
 * access token: GET /me with the token as the bearer — the backend LMS bridge (085) resolves it to the
 * LINKED VmAccount — then publish the account to the conferencing session store so the Meetings tab
 * opens authenticated (the meeting list) instead of the VideoMeet Login. Returns false (clearing any
 * session) when the caller has no linked conferencing account.
 */
export async function bridgeFromLmsToken(lmsAccessToken: string): Promise<boolean> {
  let res: Response;
  try {
    res = await fetch(`${apiBaseUrl}/me`, {
      headers: { Authorization: `Bearer ${lmsAccessToken}`, Accept: 'application/json' },
    });
  } catch {
    clearSession();
    return false;
  }
  if (!res.ok) {
    clearSession();
    return false;
  }
  const me = extractMe(await res.json().catch(() => null));
  if (me === null) {
    clearSession();
    return false;
  }
  setSession({
    accessToken: lmsAccessToken,
    refreshToken: null,
    account: me.account,
    membership: me.membership ?? null,
  });
  return true;
}

/**
 * @param lmsAccessToken when provided, the LMS principal's token — the bridge seeds the conferencing
 *   session from it so the tab opens on the meeting list. When absent, the tab shows VideoMeet's Login.
 */
export function MeetingsFold({ lmsAccessToken }: { lmsAccessToken?: string } = {}): ReactNode {
  const applied = useRef<string | null>(null);
  useEffect(() => {
    const token = lmsAccessToken ?? null;
    if (token === applied.current) return;
    applied.current = token;
    if (token !== null && token !== '') void bridgeFromLmsToken(token);
  }, [lmsAccessToken]);

  return (
    <SafeAreaProvider>
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <RootNavigator />
          </AuthProvider>
        </QueryClientProvider>
      </I18nextProvider>
    </SafeAreaProvider>
  );
}
