import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import type { components } from '@repo/api-client';
import { apiClient } from '../lib/api-client';
import { unwrap, unwrapVoid } from '../lib/api-error';

/**
 * Feature 019 — the integrations data layer over `@repo/api-client` ONLY
 * (Article XIX): machine credentials (US4), webhook subscriptions + delivery log
 * + replay (US2), and calendar connections (US3). `integration:read` lists;
 * `integration:manage` (mutating + privileged, MFA-gated) issues/rotates/revokes/
 * scopes credentials, registers/updates/deletes subscriptions, replays deliveries,
 * and connects/disconnects calendars. Mirrors apps/admin's use-machine-credentials
 * / use-webhooks / use-webhook-deliveries / use-calendar-connections.
 *
 * Once-shown secrets: the plaintext credential secret + the webhook signing secret
 * are returned EXACTLY ONCE (issue/rotate, register); the store thereafter holds
 * only a hash/ciphertext. Server-enforced: over-scope → 403, no MFA → 403, foreign
 * org → 404, unknown event type → 400, non-replayable delivery → 409, double
 * connect/disconnect → 409.
 */

// ── Machine credentials (US4) ──────────────────────────────────────────────
export type IssueCredentialDto = components['schemas']['IssueCredentialDto'];
export type IssuedCredentialDto = components['schemas']['IssuedCredentialDto'];
export type CredentialItemDto = components['schemas']['CredentialItemDto'];
export type CredentialListDto = components['schemas']['CredentialListDto'];
export type SetScopeDto = components['schemas']['SetScopeDto'];
export type CredentialStatus = CredentialItemDto['status'];
export type CredentialKind = CredentialItemDto['kind'];

// ── Webhooks (US2) ─────────────────────────────────────────────────────────
export type CreateWebhookSubscriptionDto =
  components['schemas']['CreateWebhookSubscriptionDto'];
export type IssuedWebhookSubscriptionDto =
  components['schemas']['IssuedWebhookSubscriptionDto'];
export type WebhookSubscriptionItemDto =
  components['schemas']['WebhookSubscriptionItemDto'];
export type WebhookSubscriptionListDto =
  components['schemas']['WebhookSubscriptionListDto'];
export type UpdateWebhookSubscriptionDto =
  components['schemas']['UpdateWebhookSubscriptionDto'];
export type EventCatalogDto = components['schemas']['EventCatalogDto'];
export type SubscriptionStatus = WebhookSubscriptionItemDto['status'];

// ── Webhook deliveries (US2) ───────────────────────────────────────────────
export type WebhookDeliveryItemDto =
  components['schemas']['WebhookDeliveryItemDto'];
export type WebhookDeliveryListDto =
  components['schemas']['WebhookDeliveryListDto'];
export type ReplayAckDto = components['schemas']['ReplayAckDto'];
export type DeliveryStatus = WebhookDeliveryItemDto['status'];

// ── Calendar connections (US3) ─────────────────────────────────────────────
export type ConnectCalendarDto = components['schemas']['ConnectCalendarDto'];
export type CalendarConnectionDto =
  components['schemas']['CalendarConnectionDto'];
export type CalendarConnectionListDto =
  components['schemas']['CalendarConnectionListDto'];
export type CalendarProvider = CalendarConnectionDto['provider'];
export type CalendarConnectionStatus = CalendarConnectionDto['status'];

const KEYS = {
  credentials: 'admin-machine-credentials',
  subscriptions: 'admin-webhooks',
  catalog: 'admin-webhook-event-catalog',
  deliveries: 'admin-webhook-deliveries',
  calendar: 'admin-calendar-connections',
} as const;

// ── Credentials ────────────────────────────────────────────────────────────
export function useMachineCredentials(
  orgId: string | null,
  filters: { status?: CredentialStatus } = {},
  options: { enabled?: boolean } = {},
) {
  return useInfiniteQuery({
    queryKey: [KEYS.credentials, orgId, filters.status ?? null],
    enabled: (options.enabled ?? true) && orgId !== null,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }): Promise<CredentialListDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/integrations/credentials', {
          params: {
            path: { orgId: orgId ?? '' },
            query: {
              ...(filters.status !== undefined ? { status: filters.status } : {}),
              ...(pageParam !== undefined ? { cursor: pageParam } : {}),
            },
          },
        }),
      ),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

export function useIssueCredential(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (
      body: IssueCredentialDto,
    ): Promise<IssuedCredentialDto> =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/integrations/credentials', {
          params: { path: { orgId } },
          body,
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [KEYS.credentials, orgId] });
    },
  });
}

export function useRotateCredential(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string): Promise<IssuedCredentialDto> =>
      unwrap(
        await apiClient.POST(
          '/orgs/{orgId}/integrations/credentials/{id}/rotate',
          { params: { path: { orgId, id } } },
        ),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [KEYS.credentials, orgId] });
    },
  });
}

export function useRevokeCredential(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string): Promise<CredentialItemDto> =>
      unwrap(
        await apiClient.POST(
          '/orgs/{orgId}/integrations/credentials/{id}/revoke',
          { params: { path: { orgId, id } } },
        ),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [KEYS.credentials, orgId] });
    },
  });
}

export function useSetCredentialScope(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      id: string;
      body: SetScopeDto;
    }): Promise<CredentialItemDto> =>
      unwrap(
        await apiClient.PATCH(
          '/orgs/{orgId}/integrations/credentials/{id}/scope',
          { params: { path: { orgId, id: input.id } }, body: input.body },
        ),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [KEYS.credentials, orgId] });
    },
  });
}

// ── Webhooks ─────────────────────────────────────────────────────────────
export function useWebhookEventCatalog(
  orgId: string | null,
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [KEYS.catalog, orgId],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<EventCatalogDto> =>
      unwrap(
        await apiClient.GET(
          '/orgs/{orgId}/integrations/webhooks/event-catalog',
          { params: { path: { orgId: orgId ?? '' } } },
        ),
      ),
  });
}

export function useWebhookSubscriptions(
  orgId: string | null,
  options: { enabled?: boolean } = {},
) {
  return useInfiniteQuery({
    queryKey: [KEYS.subscriptions, orgId],
    enabled: (options.enabled ?? true) && orgId !== null,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }): Promise<WebhookSubscriptionListDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/integrations/webhooks', {
          params: {
            path: { orgId: orgId ?? '' },
            query: { ...(pageParam !== undefined ? { cursor: pageParam } : {}) },
          },
        }),
      ),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

export function useCreateWebhookSubscription(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (
      body: CreateWebhookSubscriptionDto,
    ): Promise<IssuedWebhookSubscriptionDto> =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/integrations/webhooks', {
          params: { path: { orgId } },
          body,
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: [KEYS.subscriptions, orgId],
      });
    },
  });
}

export function useUpdateWebhookSubscription(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      id: string;
      body: UpdateWebhookSubscriptionDto;
    }): Promise<WebhookSubscriptionItemDto> =>
      unwrap(
        await apiClient.PATCH('/orgs/{orgId}/integrations/webhooks/{id}', {
          params: { path: { orgId, id: input.id } },
          body: input.body,
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: [KEYS.subscriptions, orgId],
      });
    },
  });
}

export function useDeleteWebhookSubscription(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string): Promise<void> => {
      unwrapVoid(
        await apiClient.DELETE('/orgs/{orgId}/integrations/webhooks/{id}', {
          params: { path: { orgId, id } },
        }),
      );
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: [KEYS.subscriptions, orgId],
      });
    },
  });
}

// ── Webhook deliveries ─────────────────────────────────────────────────────
export function useWebhookDeliveries(
  orgId: string | null,
  filters: { status?: DeliveryStatus } = {},
  options: { enabled?: boolean } = {},
) {
  return useInfiniteQuery({
    queryKey: [KEYS.deliveries, orgId, filters.status ?? null],
    enabled: (options.enabled ?? true) && orgId !== null,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }): Promise<WebhookDeliveryListDto> =>
      unwrap(
        await apiClient.GET(
          '/orgs/{orgId}/integrations/webhooks/deliveries',
          {
            params: {
              path: { orgId: orgId ?? '' },
              query: {
                ...(filters.status !== undefined ? { status: filters.status } : {}),
                ...(pageParam !== undefined ? { cursor: pageParam } : {}),
              },
            },
          },
        ),
      ),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

export function useReplayDelivery(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string): Promise<ReplayAckDto> =>
      unwrap(
        await apiClient.POST(
          '/orgs/{orgId}/integrations/webhooks/deliveries/{id}/replay',
          { params: { path: { orgId, id } } },
        ),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: [KEYS.deliveries, orgId],
      });
    },
  });
}

// ── Calendar connections ───────────────────────────────────────────────────
export function useCalendarConnections(
  orgId: string | null,
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [KEYS.calendar, orgId],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<CalendarConnectionListDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/integrations/calendar', {
          params: { path: { orgId: orgId ?? '' } },
        }),
      ),
  });
}

export function useConnectCalendar(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (
      body: ConnectCalendarDto,
    ): Promise<CalendarConnectionDto> =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/integrations/calendar/connect', {
          params: { path: { orgId } },
          body,
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [KEYS.calendar, orgId] });
    },
  });
}

export function useDisconnectCalendar(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string): Promise<CalendarConnectionDto> =>
      unwrap(
        await apiClient.POST(
          '/orgs/{orgId}/integrations/calendar/{id}/disconnect',
          { params: { path: { orgId, id } } },
        ),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [KEYS.calendar, orgId] });
    },
  });
}

export const integrationsQueryKeys = KEYS;
