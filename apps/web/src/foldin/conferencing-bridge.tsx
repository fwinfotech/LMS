import {
  bridgeSignIn,
  bridgeSignOut,
  ConferencingI18nProvider,
  setConferencingApiBaseUrl,
} from 'conferencing-foldin';
import { type ReactNode, useEffect, useRef } from 'react';
import { Outlet } from 'react-router-dom';

import { useAuth } from '../lib/auth';

// Point the folded conferencing client + bridge at the UNIFIED API: this host's API origin (same as
// apps/web's own auth uses — VITE_API_URL, else same-origin) plus the `/v1/conferencing` prefix. Without
// this the fold falls back to conferencing-web's standalone `localhost:3000` default and the only mounted
// conferencing surface silently renders signed-out in production (review H4). Runs once at module load,
// before the bridge's first bridgeSignIn.
const HOST_API_BASE = (import.meta.env['VITE_API_URL'] as string | undefined) ?? '';
setConferencingApiBaseUrl(`${HOST_API_BASE}/v1/conferencing`);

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
