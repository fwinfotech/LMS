import { useMutation, useQuery } from '@tanstack/react-query';

import { getSession, setSession } from '../context/session-store';
import { apiClient } from '../lib/api-client';
import { unwrap } from '../lib/api-error';

/**
 * Accept-invite data layer (feature 001, US1). The preview is public; acceptance
 * requires the signed-in invited account. Every call goes through the generated
 * `@repo/conferencing-api-client` only (Article XIX). On a successful accept the in-memory
 * session's active membership is updated so the app reflects the new org without
 * a re-sign-in (single active org at MVP). Expired / revoked / email-mismatch /
 * already-a-member outcomes surface as typed envelope errors.
 */

/** Public preview of an invitation token (org, role, invited email, expiry). */
export function useInvitationPreview(token: string | null) {
  return useQuery({
    queryKey: ['invitation-preview', token],
    enabled: token !== null && token !== '',
    retry: false,
    queryFn: async () =>
      unwrap(
        await apiClient.GET('/invitations/{token}', {
          params: { path: { token: token ?? '' } },
        }),
      ),
  });
}

/** Accept an invitation (signed-in invited account) and adopt the new membership. */
export function useAcceptInvitation() {
  return useMutation({
    mutationFn: async (inviteToken: string) =>
      unwrap(
        await apiClient.POST('/invitations/{token}/accept', {
          params: { path: { token: inviteToken } },
        }),
      ),
    onSuccess: (data) => {
      const current = getSession();
      if (current !== null) {
        setSession({
          ...current,
          membership: {
            organizationId: data.organization.id,
            role: data.membership.role,
          },
        });
      }
    },
  });
}
