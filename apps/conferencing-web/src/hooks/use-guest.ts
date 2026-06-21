import { useMutation } from '@tanstack/react-query';

import { unwrap } from '../lib/api-error';
import { apiClient } from './use-auth';

/**
 * T066 — guest identity hooks (US3). The guest session token lives in
 * sessionStorage only (per-tab, gone when the tab closes) so a reconnect
 * within the authorization window resolves to the SAME guest identity
 * (FR-036) without ever creating an account.
 */
const GUEST_TOKEN_KEY = 'videomeet.guest-token';

export function getStoredGuestToken(): string | null {
  return window.sessionStorage.getItem(GUEST_TOKEN_KEY);
}

export function storeGuestToken(token: string): void {
  window.sessionStorage.setItem(GUEST_TOKEN_KEY, token);
}

export function clearStoredGuestToken(): void {
  window.sessionStorage.removeItem(GUEST_TOKEN_KEY);
}

/** Display-name-only identification against a join authorization (FR-039). */
export function useGuestIdentify() {
  return useMutation({
    mutationFn: async (input: { joinToken: string; displayName: string }) =>
      unwrap(await apiClient.POST('/guest/identify', { body: input })),
    onSuccess: (data) => storeGuestToken(data.guestToken),
  });
}

/** Reconnect: resolves the stored guest token to the same identity. */
export function useGuestResume() {
  return useMutation({
    mutationFn: async (guestToken: string) =>
      unwrap(await apiClient.POST('/guest/resume', { body: { guestToken } })),
    onSuccess: (data) => storeGuestToken(data.guestToken),
    onError: () => clearStoredGuestToken(),
  });
}
