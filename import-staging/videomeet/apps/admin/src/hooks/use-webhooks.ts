import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { components } from '@repo/api-client';
import { apiClient } from './use-auth';
import { unwrap, unwrapVoid } from '../lib/api-error';

/**
 * Feature 019 (US2) — the webhook-subscription data layer over the generated client
 * only (Article XIX). `integration:read` lists + reads the event catalog;
 * `integration:manage` (mutating + privileged, MFA-gated) registers/updates/deletes.
 * The signing secret is returned ONCE on register; the store thereafter holds only an
 * encrypted secret. The event catalog is the source of truth for subscribable types
 * (an unknown type → 400 UNKNOWN_EVENT_TYPE, server-enforced).
 */

export type CreateWebhookSubscriptionDto = components['schemas']['CreateWebhookSubscriptionDto'];
export type IssuedWebhookSubscriptionDto = components['schemas']['IssuedWebhookSubscriptionDto'];
export type WebhookSubscriptionItemDto = components['schemas']['WebhookSubscriptionItemDto'];
export type WebhookSubscriptionListDto = components['schemas']['WebhookSubscriptionListDto'];
export type UpdateWebhookSubscriptionDto = components['schemas']['UpdateWebhookSubscriptionDto'];
export type EventCatalogDto = components['schemas']['EventCatalogDto'];

const KEY = 'admin-webhooks';
const CATALOG_KEY = 'admin-webhook-event-catalog';

/** The subscribable webhook event-type catalog (the source of truth). */
export function useWebhookEventCatalog(
  orgId: string | null,
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [CATALOG_KEY, orgId],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<EventCatalogDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/integrations/webhooks/event-catalog', {
          params: { path: { orgId: orgId ?? '' } },
        }),
      ),
  });
}

/** List the org's webhook subscriptions (cursor-paged, never the secret). */
export function useWebhookSubscriptions(
  orgId: string | null,
  options: { enabled?: boolean } = {},
) {
  return useInfiniteQuery({
    queryKey: [KEY, orgId],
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

/** Register a subscription — returns the signing secret EXACTLY ONCE. */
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
      void queryClient.invalidateQueries({ queryKey: [KEY, orgId] });
    },
  });
}

/** Update a subscription (url / eventTypes / enable-disable). */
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
      void queryClient.invalidateQueries({ queryKey: [KEY, orgId] });
    },
  });
}

/** Delete a subscription (soft-tombstone; stops delivery). */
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
      void queryClient.invalidateQueries({ queryKey: [KEY, orgId] });
    },
  });
}

export const webhookQueryKeys = { subscriptions: KEY, catalog: CATALOG_KEY } as const;
