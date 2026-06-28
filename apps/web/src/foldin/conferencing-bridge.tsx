import { bridgeSignIn, bridgeSignOut, ConferencingI18nProvider } from 'conferencing-foldin';
import { type ReactNode, useEffect, useRef } from 'react';
import { Outlet } from 'react-router-dom';

import { useAuth } from '../lib/auth';

/**
 * Conferencing fold-in bridge (D1). Drives the conferencing (VideoMeet) app's in-memory session from
 * the LMS principal so folded conferencing screens authenticate as the SAME signed-in user — no
 * standalone VideoMeet sign-in.
 *
 * Safety property BRIDGE-REFLECTS-PRINCIPAL: the conferencing session ALWAYS reflects the CURRENT LMS
 * principal. It is (re)hydrated whenever the access token changes and cleared on sign-out, so org A's
 * session can never linger under org B. Folded screens reuse apps/web's QueryClient (a single
 * react-query copy across the workspace) and the conferencing i18n context provided here.
 */
export const ConferencingBridge = (): ReactNode => {
  const { session } = useAuth();
  const token = session?.accessToken ?? null;
  const applied = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    // Re-apply only when the principal's token actually changes (undefined = not yet applied).
    if (token === applied.current) return;
    applied.current = token;
    if (token === null) {
      bridgeSignOut();
    } else {
      void bridgeSignIn(token);
    }
  }, [token]);

  return (
    <ConferencingI18nProvider>
      <Outlet />
    </ConferencingI18nProvider>
  );
};
