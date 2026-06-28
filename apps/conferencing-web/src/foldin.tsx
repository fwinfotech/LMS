/**
 * Fold-in barrel (integration workstream D1). Exposes the conferencing (VideoMeet) app's auth/session
 * primitives + i18n so the unified Lumen shell (apps/web) can drive conferencing screens with the LMS
 * principal instead of the standalone VideoMeet sign-in.
 *
 * This file is type-checked HERE under conferencing-web's own tsconfig; apps/web consumes it through a
 * Vite alias + an ambient module shim ('conferencing-foldin'), so apps/web's stricter tsc never compiles
 * this source (avoids the exactOptionalPropertyTypes / noUnusedLocals config divergence between apps).
 */
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';

import {
  apiBaseUrl,
  type AuthAccount,
  type AuthMembership,
  clearSession,
  getSession,
  setSession,
} from './hooks/use-auth';
import i18n from './i18n';

/** Wrap folded conferencing screens in the conferencing i18n context (its own react-i18next/i18next). */
export function ConferencingI18nProvider({ children }: { children: ReactNode }): ReactNode {
  return <I18nextProvider i18n={i18n}>{children}</I18nextProvider>;
}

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
 * Hydrate the conferencing in-memory session from an LMS access token: GET /me with the token as the
 * bearer (the 085 LMS bridge resolves the token → the LINKED conferencing account), then publish the
 * resulting account to the conferencing session store so every conferencing hook/apiClient call rides
 * the LMS identity. Returns false (clearing any prior session) when the caller has no linked
 * conferencing account — folded screens then render their SignInRequired affordance.
 */
export async function bridgeSignIn(accessToken: string): Promise<boolean> {
  let res: Response;
  try {
    res = await fetch(`${apiBaseUrl}/me`, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
      credentials: 'include',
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
    accessToken,
    refreshToken: null,
    account: me.account,
    membership: me.membership ?? null,
  });
  return true;
}

/** Clear the conferencing session (LMS sign-out / principal change). */
export function bridgeSignOut(): void {
  clearSession();
}

/** The access token currently published to conferencing screens (null when signed out). Test seam. */
export function bridgedAccessToken(): string | null {
  return getSession()?.accessToken ?? null;
}
