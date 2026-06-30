/**
 * LMS access-token mirror for the unified Lumen mobile app. The AuthProvider (src/auth) is the source
 * of truth; it pushes the current access token here via `setLmsAccessToken` so the Meetings tab's
 * conferencing bridge (and a future Workspace runtime) can read it synchronously through the stable
 * `getLmsAccessToken` / `lms-principal` seam. Reactive via subscribe for useSyncExternalStore.
 *
 * Login/refresh/sign-out now live in the AuthProvider + auth-service; this file only holds the value.
 */
let accessToken: string | null = null;
const listeners = new Set<() => void>();

export function getLmsAccessToken(): string | null {
  return accessToken;
}

/** Set by the AuthProvider whenever the session token changes (null when signed out). */
export function setLmsAccessToken(token: string | null): void {
  if (token === accessToken) return;
  accessToken = token;
  for (const listener of listeners) listener();
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
