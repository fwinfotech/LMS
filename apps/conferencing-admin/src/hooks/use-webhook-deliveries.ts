import type { components } from '@repo/conferencing-api-client';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { unwrap } from '../lib/api-error';
import { apiClient } from './use-auth';

/**
 * Feature 019 (US2) — the webhook delivery-log + replay data layer over the generated
 * client only (Article XIX). `integration:read` reads the org-scoped log + a delivery's
 * per-attempt detail; `integration:manage` (mutating + privileged, MFA-gated) replays.
 * Replay reuses the same idempotency key (a new row, same key). A non-replayable
 * delivery → 409 DELIVERY_NOT_REPLAYABLE (server-enforced). Payloads carry only
 * ids/type/timestamp (data minimization, FR-014).
 */

export type WebhookDeliveryItemDto = components['schemas']['WebhookDeliveryItemDto'];
export type WebhookDeliveryListDto = components['schemas']['WebhookDeliveryListDto'];
export type WebhookDeliveryDetailDto = components['schemas']['WebhookDeliveryDetailDto'];
export type ReplayAckDto = components['schemas']['ReplayAckDto'];

export type DeliveryStatus = 'PENDING' | 'RETRYING' | 'DELIVERED' | 'FAILED';

const LIST_KEY = 'admin-webhook-deliveries';
const DETAIL_KEY = 'admin-webhook-delivery-detail';

/** The org's webhook delivery log (filterable, cursor-paged). */
export function useWebhookDeliveries(
  orgId: string | null,
  filters: { subscriptionId?: string; status?: DeliveryStatus; eventType?: string } = {},
  options: { enabled?: boolean } = {},
) {
  return useInfiniteQuery({
    queryKey: [
      LIST_KEY,
      orgId,
      filters.subscriptionId ?? null,
      filters.status ?? null,
      filters.eventType ?? null,
    ],
    enabled: (options.enabled ?? true) && orgId !== null,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }): Promise<WebhookDeliveryListDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/integrations/webhooks/deliveries', {
          params: {
            path: { orgId: orgId ?? '' },
            query: {
              ...(filters.subscriptionId !== undefined
                ? { subscriptionId: filters.subscriptionId }
                : {}),
              ...(filters.status !== undefined ? { status: filters.status } : {}),
              ...(filters.eventType !== undefined ? { eventType: filters.eventType } : {}),
              ...(pageParam !== undefined ? { cursor: pageParam } : {}),
            },
          },
        }),
      ),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

/** A delivery with its per-attempt log + (minimum-metadata) payload. */
export function useWebhookDelivery(
  orgId: string | null,
  deliveryId: string | null,
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [DETAIL_KEY, orgId, deliveryId],
    enabled: (options.enabled ?? false) && orgId !== null && deliveryId !== null,
    queryFn: async (): Promise<WebhookDeliveryDetailDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/integrations/webhooks/deliveries/{id}', {
          params: { path: { orgId: orgId ?? '', id: deliveryId ?? '' } },
        }),
      ),
  });
}

/** Replay a delivery (new row, same idempotency key). */
export function useReplayDelivery(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string): Promise<ReplayAckDto> =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/integrations/webhooks/deliveries/{id}/replay', {
          params: { path: { orgId, id } },
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [LIST_KEY, orgId] });
    },
  });
}

export const webhookDeliveryQueryKeys = { list: LIST_KEY, detail: DETAIL_KEY } as const;
