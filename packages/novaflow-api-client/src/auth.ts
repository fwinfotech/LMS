/**
 * Auth bridge (frontend constitution Art. 2). The client reads the active principal from an
 * AuthProvider and stamps it onto every request as the dev-auth headers the sync-server expects
 * (`x-account-id` / `x-workspace-id` / `x-role`, + optional bearer for future SSO). Auth is
 * DISPLAY-ONLY on the client — the server is the sole authority; decoded role only gates UI.
 *
 * On a 401 the client asks the provider to `refresh()` exactly once and retries once (REFRESH-ONCE).
 */
export interface AuthState {
  accountId: string;
  workspaceId: string;
  role: string;
  /** Optional bearer token (WebAuthn/SSO is deferred; header auth is the current stand-in). */
  token?: string;
}

export interface AuthProvider {
  /** Current auth, or null when signed out. */
  current(): AuthState | null;
  /** Try to obtain fresh credentials. Resolves true if `current()` now returns usable auth. */
  refresh(): Promise<boolean>;
}

export function authHeaders(state: AuthState | null): Record<string, string> {
  if (!state) return {};
  const headers: Record<string, string> = {
    'x-account-id': state.accountId,
    'x-workspace-id': state.workspaceId,
    'x-role': state.role,
  };
  if (state.token) headers['authorization'] = `Bearer ${state.token}`;
  return headers;
}

export interface MemoryAuthOptions {
  /** How to mint fresh credentials (e.g. token refresh). Single-flighted by MemoryAuthProvider. */
  onRefresh?: (current: AuthState | null) => Promise<AuthState | null>;
}

/**
 * In-memory AuthProvider with single-flighted refresh: concurrent 401s share one refresh call,
 * so a burst of requests can't trigger a refresh storm.
 */
export class MemoryAuthProvider implements AuthProvider {
  private state: AuthState | null;
  private readonly onRefresh: ((current: AuthState | null) => Promise<AuthState | null>) | undefined;
  private inFlight: Promise<boolean> | null = null;

  constructor(initial: AuthState | null = null, options: MemoryAuthOptions = {}) {
    this.state = initial;
    this.onRefresh = options.onRefresh;
  }

  current(): AuthState | null {
    return this.state;
  }

  set(state: AuthState | null): void {
    this.state = state;
  }

  signOut(): void {
    this.state = null;
  }

  refresh(): Promise<boolean> {
    if (!this.onRefresh) return Promise.resolve(false);
    if (this.inFlight) return this.inFlight;
    const run = this.onRefresh(this.state)
      .then((next) => {
        this.state = next;
        return next !== null;
      })
      .catch(() => false)
      .finally(() => {
        this.inFlight = null;
      });
    this.inFlight = run;
    return run;
  }
}
