import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react';

import { type ApiFetch, type AuthBridge, createApiFetch } from './api';

const BASE_URL = (import.meta.env['VITE_API_URL'] as string | undefined) ?? '';

interface Session {
  accessToken: string;
  role: string;
  accountId: string;
  tenantId: string;
  email: string;
}

interface AuthValue {
  session: Session | null;
  apiFetch: ApiFetch;
  login: (orgId: string, email: string, password: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthValue | null>(null);

const REFRESH_KEY = 'lumen.refresh';
const ORG_KEY = 'lumen.org';
const EMAIL_KEY = 'lumen.email';

/** Decode a JWT payload for display only (role-aware UI). Never trusted for authorization. */
export const decodeClaims = (token: string): { role?: string; sub?: string; tenantId?: string } => {
  try {
    const part = token.split('.')[1];
    if (part === undefined) return {};
    return JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))) as Record<string, string>;
  } catch {
    return {};
  }
};

/**
 * Auth context (030). Holds the access token in memory and the refresh token in localStorage, drives
 * the 401→refresh→retry bridge consumed by the API transport, and exposes a role for role-aware UI.
 */
export const AuthProvider = ({ children }: { children: ReactNode }): ReactNode => {
  const [session, setSession] = useState<Session | null>(null);
  const tokenRef = useRef<string | null>(null);

  const setFromTokens = useCallback((accessToken: string, refreshToken: string) => {
    tokenRef.current = accessToken;
    localStorage.setItem(REFRESH_KEY, refreshToken);
    const claims = decodeClaims(accessToken);
    setSession({
      accessToken,
      role: claims.role ?? 'learner',
      accountId: claims.sub ?? '',
      tenantId: claims.tenantId ?? '',
      email: localStorage.getItem(EMAIL_KEY) ?? '',
    });
  }, []);

  const logout = useCallback(() => {
    tokenRef.current = null;
    localStorage.removeItem(REFRESH_KEY);
    localStorage.removeItem(EMAIL_KEY);
    setSession(null);
  }, []);

  const bridge = useMemo<AuthBridge>(
    () => ({
      getAccessToken: () => tokenRef.current,
      refresh: async () => {
        const refreshToken = localStorage.getItem(REFRESH_KEY);
        if (refreshToken === null) return false;
        const res = await fetch(`${BASE_URL}/v1/auth/refresh`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ refreshToken }),
        });
        if (!res.ok) return false;
        const body = (await res.json()) as { data: { accessToken: string; refreshToken: string } };
        setFromTokens(body.data.accessToken, body.data.refreshToken);
        return true;
      },
      onUnauthorized: logout,
    }),
    [logout, setFromTokens],
  );

  const apiFetch = useMemo(() => createApiFetch(BASE_URL, bridge), [bridge]);

  const login = useCallback(
    async (orgId: string, email: string, password: string) => {
      localStorage.setItem(ORG_KEY, orgId);
      localStorage.setItem(EMAIL_KEY, email);
      const res = await fetch(`${BASE_URL}/v1/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-Org-Id': orgId },
        body: JSON.stringify({ email, password }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        throw new Error(body.error?.message ?? 'Login failed');
      }
      const body = (await res.json()) as { data: { accessToken: string; refreshToken: string } };
      setFromTokens(body.data.accessToken, body.data.refreshToken);
    },
    [setFromTokens],
  );

  const value = useMemo<AuthValue>(
    () => ({ session, apiFetch, login, logout }),
    [session, apiFetch, login, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = (): AuthValue => {
  const ctx = useContext(AuthContext);
  if (ctx === null) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
};
