import {
  type AuthProvider,
  type AuthState,
  MemoryAuthProvider,
  type NovaFlowClient,
} from '@repo/novaflow-api-client';

/**
 * Mobile auth bridge (041, T048): the RN shell authenticates via REAL sessions using the SHARED
 * api-client AuthProvider — no new screens this epic. The provider stamps the session token onto
 * every request and refreshes it exactly once on a 401 (REFRESH-ONCE, shared with web). Role is
 * server-authoritative; the client value is display-only.
 *
 * This is framework-agnostic (no React/RN imports) so it stays in the shared-core layer (Art. X).
 */
export interface MobileSession {
  provider: AuthProvider;
  /** Sign in with email + secret in the given active workspace; resolves the server role. */
  login(email: string, secret: string, workspaceId: string): Promise<AuthState>;
  /** Revoke the server session and clear local credentials. */
  logout(): Promise<void>;
  current(): AuthState | null;
}

/**
 * Build the mobile session. `getClient` is a lazy accessor so the client (which needs this
 * provider for auth headers) and the provider (which needs the client for refresh) can be wired
 * without a construction cycle — the same pattern the web runtime uses.
 */
export function createMobileSession(getClient: () => NovaFlowClient): MobileSession {
  const provider = new MemoryAuthProvider(null, {
    onRefresh: async (current) => {
      if (!current?.token) return null;
      try {
        const session = await getClient().refreshSession();
        return { ...current, token: session.token };
      } catch {
        return null;
      }
    },
  });

  return {
    provider,
    current: () => provider.current(),
    async login(email, secret, workspaceId) {
      const client = getClient();
      const session = await client.login(email, secret);
      const initial: AuthState = { accountId: session.accountId, workspaceId, role: 'member', token: session.token };
      provider.set(initial);
      const me = await client.me();
      const next: AuthState = { ...initial, role: me.role };
      provider.set(next);
      return next;
    },
    async logout() {
      try {
        await getClient().logout();
      } finally {
        provider.signOut();
      }
    },
  };
}
