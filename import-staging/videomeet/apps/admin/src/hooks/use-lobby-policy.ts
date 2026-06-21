import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { components } from '@repo/api-client';
import { apiClient } from './use-auth';
import { unwrap, unwrapVoid } from '../lib/api-error';

/**
 * T065/T088 — admin lobby policy data layer (US3/US4, R14). Org-wide auto-admit
 * rule CRUD and meeting-scoped pre-screening grant CRUD, all through the
 * generated `@repo/api-client` only (Article XIX). The fixed precedence
 * (lock > HOLD > ADMIT > default-hold) is server-side; the editor only surfaces
 * it as a note. Permission gating here is UI-only — authorization is enforced
 * server-side (`lobby:policy:manage`).
 */

export type AutoAdmitRuleDto = components['schemas']['AutoAdmitRuleDto'];
export type CreateAutoAdmitRuleDto =
  components['schemas']['CreateAutoAdmitRuleDto'];
export type UpdateAutoAdmitRuleDto =
  components['schemas']['UpdateAutoAdmitRuleDto'];
export type PreScreeningGrantDto =
  components['schemas']['PreScreeningGrantDto'];

const RULES_KEY = 'lobby-auto-admit-rules';
const GRANTS_KEY = 'lobby-prescreening-grants';

// ── Auto-admit rules (org-wide) ──────────────────────────────────────────────

export function useAutoAdmitRules(orgId: string | null) {
  return useQuery({
    queryKey: [RULES_KEY, orgId],
    enabled: orgId !== null,
    queryFn: async () =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/lobby/auto-admit-rules', {
          params: { path: { orgId: orgId ?? '' } },
        }),
      ),
  });
}

export function useCreateAutoAdmitRule(orgId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: CreateAutoAdmitRuleDto) =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/lobby/auto-admit-rules', {
          params: { path: { orgId: orgId ?? '' } },
          body,
        }),
      ),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: [RULES_KEY] }),
  });
}

export function useUpdateAutoAdmitRule(orgId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      ruleId: string;
      body: UpdateAutoAdmitRuleDto;
    }) =>
      unwrap(
        await apiClient.PATCH(
          '/orgs/{orgId}/lobby/auto-admit-rules/{ruleId}',
          {
            params: { path: { orgId: orgId ?? '', ruleId: input.ruleId } },
            body: input.body,
          },
        ),
      ),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: [RULES_KEY] }),
  });
}

export function useDeleteAutoAdmitRule(orgId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (ruleId: string) => {
      unwrapVoid(
        await apiClient.DELETE(
          '/orgs/{orgId}/lobby/auto-admit-rules/{ruleId}',
          { params: { path: { orgId: orgId ?? '', ruleId } } },
        ),
      );
    },
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: [RULES_KEY] }),
  });
}

// ── Pre-screening grants (meeting-scoped) ────────────────────────────────────

export function usePreScreeningGrants(
  orgId: string | null,
  meetingId: string | null,
) {
  return useQuery({
    queryKey: [GRANTS_KEY, orgId, meetingId],
    enabled: orgId !== null && meetingId !== null && meetingId !== '',
    queryFn: async () =>
      unwrap(
        await apiClient.GET(
          '/orgs/{orgId}/meetings/{meetingId}/lobby/prescreening-grants',
          {
            params: { path: { orgId: orgId ?? '', meetingId: meetingId ?? '' } },
          },
        ),
      ),
  });
}

export function useGrantPreScreening(
  orgId: string | null,
  meetingId: string,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (assistantAccountId: string) =>
      unwrap(
        await apiClient.POST(
          '/orgs/{orgId}/meetings/{meetingId}/lobby/prescreening-grants',
          {
            params: { path: { orgId: orgId ?? '', meetingId } },
            body: { assistantAccountId },
          },
        ),
      ),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: [GRANTS_KEY] }),
  });
}

export function useRevokePreScreening(
  orgId: string | null,
  meetingId: string,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (grantId: string) => {
      unwrapVoid(
        await apiClient.DELETE(
          '/orgs/{orgId}/meetings/{meetingId}/lobby/prescreening-grants/{grantId}',
          { params: { path: { orgId: orgId ?? '', meetingId, grantId } } },
        ),
      );
    },
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: [GRANTS_KEY] }),
  });
}
