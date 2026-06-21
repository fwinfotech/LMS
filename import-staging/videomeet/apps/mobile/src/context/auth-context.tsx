import { createContext, useContext, useMemo, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { OrgRole } from '@repo/shared';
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

export interface OrgContext {
  orgId: string;
  role: OrgRole;
}

export interface AuthContextValue {
  session: AuthSession | null;
  signedIn: boolean;
  /** The active org membership (single active org at MVP), or null. */
  org: OrgContext | null;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const session = useSyncExternalStore(subscribe, getSession, getSession);
  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      signedIn: session !== null,
      org:
        session !== null && session.membership !== null
          ? {
              orgId: session.membership.organizationId,
              role: session.membership.role,
            }
          : null,
    }),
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

/**
 * Resolves the active org context from the in-memory session (single active org
 * at MVP). UI gating only (hide/disable controls) — authorization is always
 * server-side (Article VI).
 */
export function useOrgContext(): OrgContext | null {
  return useAuth().org;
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

/** Second factor: completes sign-in with a TOTP code or one recovery code. */
export function useMfaChallenge() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      mfaToken: string;
      code?: string;
      recoveryCode?: string;
    }): Promise<void> => {
      const body: {
        mfaToken: string;
        code?: string;
        recoveryCode?: string;
      } = { mfaToken: input.mfaToken };
      if (input.code !== undefined) body.code = input.code;
      if (input.recoveryCode !== undefined) body.recoveryCode = input.recoveryCode;
      const { data, error, response } = await apiClient.POST(
        '/auth/mfa/challenge',
        { body },
      );
      if (error !== undefined || data === undefined) {
        throw toApiRequestError(error, response);
      }
      if (data.accessToken === undefined || data.account === undefined) {
        throw new Error('Malformed challenge response');
      }
      setSession({
        accessToken: data.accessToken,
        refreshToken: data.refreshToken ?? null,
        account: data.account,
        membership: data.membership ?? null,
      });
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
