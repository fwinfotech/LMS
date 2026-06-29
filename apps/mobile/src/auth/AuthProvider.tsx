import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
} from 'react';

import { setLmsAccessToken } from '../lib/lms-auth';
import { authReducer, type AuthState, initialAuthState } from './auth-machine';
import { type AuthApi, performLogin, performRefresh } from './auth-service';
import { createLmsAuthApi } from './lms-auth-api';
import { loadInitialAuth } from './session';
import { createMemoryTokenStore, type TokenStore } from './token-store';

interface AuthContextValue {
  state: AuthState;
  /** Run a login attempt. Never throws — failures land in `state` (status 'error'). */
  login: (email: string, password: string) => Promise<void>;
  /** Clear the persisted session and return to the sign-in screen. */
  logout: () => Promise<void>;
  /** Live access-token getter for the api-client bridge / offline fetchers. */
  getAccessToken: () => string | null;
  /** Refresh callback for the api-client bridge; resolves true when a fresh token is available. */
  refresh: () => Promise<boolean>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Auth provider (slice 204). Owns the session reducer, restores a persisted session at startup, and
 * exposes login/logout plus a live token getter the rest of the app uses to authenticate requests. The
 * heavy lifting is in the tested core (auth-machine / auth-service / session); this is thin glue. The
 * TokenStore defaults to in-memory — binding the keychain-backed store on device is a follow-up.
 */
export function AuthProvider({
  children,
  store: storeProp,
  api: apiProp,
}: {
  children: ReactNode;
  store?: TokenStore;
  api?: AuthApi;
}): ReactNode {
  const [state, dispatch] = useReducer(authReducer, initialAuthState);
  const store = useMemo<TokenStore>(() => storeProp ?? createMemoryTokenStore(), [storeProp]);
  const api = useMemo<AuthApi>(() => apiProp ?? createLmsAuthApi(), [apiProp]);

  // A ref mirror of the access token so getAccessToken() always reads the latest value even when it
  // was captured once (by the api-client bridge / offline fetchers).
  const tokenRef = useRef<string | null>(null);
  tokenRef.current = state.accessToken;

  // Mirror the token into the lms-auth seam the Meetings (conferencing) bridge reads.
  useEffect(() => {
    setLmsAccessToken(state.accessToken);
  }, [state.accessToken]);

  // Restore any persisted session once at startup.
  useEffect(() => {
    let active = true;
    void loadInitialAuth(store).then((action) => {
      if (active) dispatch(action);
    });
    return () => {
      active = false;
    };
  }, [store]);

  const login = useCallback(
    async (email: string, password: string): Promise<void> => {
      dispatch({ type: 'LOGIN_STARTED' });
      dispatch(await performLogin(api, store, email, password));
    },
    [api, store],
  );

  const logout = useCallback(async (): Promise<void> => {
    await store.clear();
    dispatch({ type: 'LOGGED_OUT' });
  }, [store]);

  const refresh = useCallback(async (): Promise<boolean> => {
    const next = await performRefresh(api, store, state.refreshToken);
    if (next === null) {
      dispatch({ type: 'LOGGED_OUT' });
      return false;
    }
    dispatch({ type: 'REFRESHED', accessToken: next });
    return true;
  }, [api, store, state.refreshToken]);

  const getAccessToken = useCallback((): string | null => tokenRef.current, []);

  const value = useMemo<AuthContextValue>(
    () => ({ state, login, logout, getAccessToken, refresh }),
    [state, login, logout, getAccessToken, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (ctx === null) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
