import type { AuthProvider, AuthState, NovaFlowClient } from '@repo/novaflow-api-client';
import { create, type StoreApi, type UseBoundStore } from 'zustand';

/**
 * Session store (041): the active principal, now backed by a REAL server session token. The role is
 * authoritative from the server (`/v1/auth/me`) and is display-only on the client (it gates UI
 * affordances; the server enforces). Switching workspace or signing out fires `onContextChange`,
 * which the runtime wires to a query-cache purge so tenant A's data can never render under tenant B
 * (WORKSPACE-PURGE).
 */
export interface SessionState {
  auth: AuthState | null;
  /** Real sign-in: exchange email+secret for a session token, then resolve role from the server. */
  signIn: (auth: AuthState) => void;
  signOut: () => void;
  switchWorkspace: (workspaceId: string) => void;
  /** Replace the active role (resolved from the server on login / workspace switch). */
  setRole: (role: string) => void;
}

export interface SessionDeps {
  /** Invoked whenever the tenant context changes (switch workspace, sign out). */
  onContextChange: () => void;
}

export type SessionStore = UseBoundStore<StoreApi<SessionState>>;

export function createSessionStore(deps: SessionDeps): SessionStore {
  return create<SessionState>()((set, get) => ({
    auth: null,
    signIn: (auth) => set({ auth }),
    signOut: () => {
      if (get().auth === null) return;
      set({ auth: null });
      deps.onContextChange();
    },
    switchWorkspace: (workspaceId) => {
      const current = get().auth;
      if (!current || current.workspaceId === workspaceId) return;
      set({ auth: { ...current, workspaceId } });
      deps.onContextChange();
    },
    setRole: (role) => {
      const current = get().auth;
      if (!current || current.role === role) return;
      set({ auth: { ...current, role } });
    },
  }));
}

/**
 * Adapt the session store to api-client's AuthProvider. `refresh` calls the real
 * `POST /v1/auth/refresh` endpoint (single-flighted by the caller) and rotates the stored token; on
 * failure the session is cleared so the UI falls back to sign-in (REFRESH-ONCE upstream).
 */
export function storeAuthProvider(store: SessionStore, getClient: () => NovaFlowClient): AuthProvider {
  let inFlight: Promise<boolean> | null = null;
  return {
    current: () => store.getState().auth,
    refresh: () => {
      if (inFlight) return inFlight;
      const current = store.getState().auth;
      if (!current?.token) return Promise.resolve(false);
      const run = getClient()
        .refreshSession()
        .then((session) => {
          const auth = store.getState().auth;
          if (!auth) return false;
          store.getState().signIn({ ...auth, token: session.token });
          return true;
        })
        .catch(() => {
          store.getState().signOut();
          return false;
        })
        .finally(() => {
          inFlight = null;
        });
      inFlight = run;
      return run;
    },
  };
}

/** Real login flow: authenticate, then resolve the server-side role for the active workspace. */
export async function performLogin(
  client: NovaFlowClient,
  store: SessionStore,
  email: string,
  secret: string,
  workspaceId: string,
): Promise<void> {
  const session = await client.login(email, secret);
  // Establish the token first so `me()` is authenticated.
  store.getState().signIn({ accountId: session.accountId, workspaceId, role: 'member', token: session.token });
  const me = await client.me();
  store.getState().setRole(me.role);
}

/**
 * Switch the active workspace and RE-RESOLVE the role from the server for the new workspace (FR-032).
 * The cache is purged by `switchWorkspace` (WORKSPACE-PURGE); if the account has no membership in the
 * target workspace, `me()` fails and the role falls back to guest (the server denies regardless).
 */
export async function performSwitchWorkspace(
  client: NovaFlowClient,
  store: SessionStore,
  workspaceId: string,
): Promise<void> {
  store.getState().switchWorkspace(workspaceId);
  try {
    const me = await client.me();
    store.getState().setRole(me.role);
  } catch {
    store.getState().setRole('guest');
  }
}

/** Real logout: revoke the server session, then clear local state. */
export async function performLogout(client: NovaFlowClient, store: SessionStore): Promise<void> {
  try {
    await client.logout();
  } finally {
    store.getState().signOut();
  }
}
