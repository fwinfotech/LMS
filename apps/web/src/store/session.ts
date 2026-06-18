import type { AuthProvider, AuthState } from '@novaflow/api-client';
import { create, type StoreApi, type UseBoundStore } from 'zustand';

/**
 * Session store: the active principal (dev-auth headers stand-in for SSO). Auth is display-only —
 * the role gates UI affordances; the server enforces. Switching workspace or signing out fires
 * `onContextChange`, which the runtime wires to a query-cache purge so tenant A's cached data can
 * never render under tenant B (WORKSPACE-PURGE).
 */
export interface SessionState {
  auth: AuthState | null;
  signIn: (auth: AuthState) => void;
  signOut: () => void;
  switchWorkspace: (workspaceId: string) => void;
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
  }));
}

/** Adapt the session store to api-client's AuthProvider. Dev header-auth has nothing to refresh. */
export function storeAuthProvider(store: SessionStore): AuthProvider {
  return {
    current: () => store.getState().auth,
    refresh: () => Promise.resolve(false),
  };
}
