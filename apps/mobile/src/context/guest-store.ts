/**
 * In-memory guest/session token store for the mobile join + lobby flows
 * (mirrors apps/web's use-guest sessionStorage seam). RN has no `sessionStorage`,
 * so the per-tab web semantics map to a process-lifetime in-memory value here; a
 * later batch can persist it to the platform secure store behind this same seam.
 *
 * The token is the feature-002 guest_session / meeting_host JWT issued by the
 * join flow. It authorizes the public lobby + consent planes (Bearer for reads,
 * in the body for decisions). Kept as a standalone module (not a hook) so the
 * lobby socket boundary can read it without a React boundary.
 */

let guestToken: string | null = null;

export function getGuestToken(): string | null {
  return guestToken;
}

export function storeGuestToken(token: string): void {
  guestToken = token;
}

export function clearGuestToken(): void {
  guestToken = null;
}
