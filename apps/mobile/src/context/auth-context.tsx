import { createContext, useContext, useMemo, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../lib/api-client';
import { toApiRequestError } from '../lib/api-error';
import {
  clearSession,
  getSession,
  setSession,
  subscribe,
  type AuthSession,
} from './session-store';

/**
 * Auth/session context for the mobile shell. The reactive view of the
 * in-memory session is exposed via `useAuth`; sign-in / sign-out mutations
 * follow apps/web's pattern (password step + MFA branch + sign-out) using the
 * generated client only. Per-feature auth screens (later batches) consume this.
 */

export interface AuthContextValue {
  session: AuthSession | null;
  signedIn: boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const session = useSyncExternalStore(subscribe, getSession, getSession);
  const value = useMemo<AuthContextValue>(
    () => ({ session, signedIn: session !== null }),
    [session],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** Reactive view of the in-memory session. */
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (ctx === null) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}

export type SignInResult =
  | { status: 'ok' }
  | { status: 'mfa_required'; mfaToken: string };

/** Password step of sign-in; MFA-enrolled accounts get an `mfa_required` branch. */
export function useSignIn() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      email: string;
      password: string;
    }): Promise<SignInResult> => {
      const { data, error, response } = await apiClient.POST('/auth/signin', {
        body: input,
      });
      if (error !== undefined || data === undefined) {
        throw toApiRequestError(error, response);
      }
      if (data.status === 'mfa_required') {
        return { status: 'mfa_required', mfaToken: data.mfaToken ?? '' };
      }
      if (data.accessToken === undefined || data.account === undefined) {
        throw new Error('Malformed sign-in response');
      }
      setSession({
        accessToken: data.accessToken,
        refreshToken: data.refreshToken ?? null,
        account: data.account,
        membership: data.membership ?? null,
      });
      return { status: 'ok' };
    },
    onSuccess: () => queryClient.invalidateQueries(),
  });
}

/** Ends the session server-side and clears the in-memory state. */
export function useSignOut() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (): Promise<void> => {
      await apiClient.POST('/auth/signout');
      clearSession();
    },
    onSuccess: () => queryClient.clear(),
  });
}
