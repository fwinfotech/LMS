/**
 * LMS auth for the unified Lumen mobile app (mobile end-to-end). Holds the LMS access token in memory
 * and exposes it as the principal the Meetings tab bridges into the conferencing session (and a future
 * Workspace runtime). Reactive via subscribe/getSnapshot for useSyncExternalStore.
 *
 * Dev config: points at the local unified API; the org id is the seeded demo tenant. A later batch will
 * make these configurable + persist the refresh token to the platform secure store.
 */
const LMS_API_BASE = 'http://localhost:3000/v1';
const DEMO_ORG_ID = '00000000-0000-7000-8000-000000000001';

let accessToken: string | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

export function getLmsAccessToken(): string | null {
  return accessToken;
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

interface LoginBody {
  data?: { accessToken?: string };
  error?: { message?: string };
}

/** Exchange email + password for an LMS access token (POST /v1/auth/login). */
export async function lmsLogin(email: string, password: string): Promise<void> {
  const res = await fetch(`${LMS_API_BASE}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-Org-Id': DEMO_ORG_ID },
    body: JSON.stringify({ email, password }),
  });
  const body = (await res.json().catch(() => ({}))) as LoginBody;
  if (!res.ok) {
    throw new Error(body.error?.message ?? `Sign-in failed (${res.status})`);
  }
  const token = body.data?.accessToken ?? null;
  if (token === null) throw new Error('No access token in the response');
  accessToken = token;
  notify();
}

export function lmsSignOut(): void {
  accessToken = null;
  notify();
}
