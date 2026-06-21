import type { components } from '@repo/conferencing-api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { apiClient } from '../lib/api-client';
import { unwrap } from '../lib/api-error';

/**
 * Feature 015 — the billing data layer over `@repo/conferencing-api-client` ONLY (Article XIX).
 * `billing:read` reads (subscription/trial status, seats, add-ons, invoices,
 * entitlements, the plan catalog); `billing:manage` (Owner-only, mutating +
 * privileged, MFA-gated) writes (change plan, update seats, toggle add-on). Mirrors
 * apps/admin's use-billing. Server-enforced: foreign org → 404, non-finance/Auditor
 * → 403, no MFA → 403, seat-floor breach → 409 SEAT_FLOOR_BREACH.
 */

export type SubscriptionViewDto = components['schemas']['SubscriptionViewDto'];
export type SeatsViewDto = components['schemas']['SeatsViewDto'];
export type EntitlementsViewDto = components['schemas']['EntitlementsViewDto'];
export type AddOnsListDto = components['schemas']['AddOnsListDto'];
export type AddOnItemDto = components['schemas']['AddOnItemDto'];
export type InvoiceListDto = components['schemas']['InvoiceListDto'];
export type InvoiceSummaryDto = components['schemas']['InvoiceSummaryDto'];
export type PlanCatalogDto = components['schemas']['PlanCatalogDto'];

const KEYS = {
  subscription: 'billing-subscription',
  seats: 'billing-seats',
  addOns: 'billing-add-ons',
  invoices: 'billing-invoices',
  entitlements: 'billing-entitlements',
  plans: 'billing-plans',
} as const;

export function useSubscription(orgId: string | null) {
  return useQuery({
    queryKey: [KEYS.subscription, orgId],
    enabled: orgId !== null,
    queryFn: async (): Promise<SubscriptionViewDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/billing/subscription', {
          params: { path: { orgId: orgId ?? '' } },
        }),
      ),
  });
}

export function useSeats(orgId: string | null) {
  return useQuery({
    queryKey: [KEYS.seats, orgId],
    enabled: orgId !== null,
    queryFn: async (): Promise<SeatsViewDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/billing/seats', {
          params: { path: { orgId: orgId ?? '' } },
        }),
      ),
  });
}

export function useAddOns(orgId: string | null) {
  return useQuery({
    queryKey: [KEYS.addOns, orgId],
    enabled: orgId !== null,
    queryFn: async (): Promise<AddOnsListDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/billing/add-ons', {
          params: { path: { orgId: orgId ?? '' } },
        }),
      ),
  });
}

export function useInvoices(orgId: string | null) {
  return useQuery({
    queryKey: [KEYS.invoices, orgId],
    enabled: orgId !== null,
    queryFn: async (): Promise<InvoiceListDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/billing/invoices', {
          params: { path: { orgId: orgId ?? '' } },
        }),
      ),
  });
}

export function useEntitlements(orgId: string | null) {
  return useQuery({
    queryKey: [KEYS.entitlements, orgId],
    enabled: orgId !== null,
    queryFn: async (): Promise<EntitlementsViewDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/billing/entitlements', {
          params: { path: { orgId: orgId ?? '' } },
        }),
      ),
  });
}

export function usePlans(orgId: string | null) {
  return useQuery({
    queryKey: [KEYS.plans, orgId],
    enabled: orgId !== null,
    queryFn: async (): Promise<PlanCatalogDto> => unwrap(await apiClient.GET('/billing/plans', {})),
  });
}

export function useChangePlan(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (planKey: string): Promise<SubscriptionViewDto> =>
      unwrap(
        await apiClient.PUT('/orgs/{orgId}/billing/subscription/plan', {
          params: { path: { orgId } },
          body: { planKey },
        }),
      ),
    onSuccess: () => invalidateBilling(queryClient, orgId),
  });
}

export function useUpdateSeats(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (seats: number): Promise<SeatsViewDto> =>
      unwrap(
        await apiClient.PUT('/orgs/{orgId}/billing/seats', {
          params: { path: { orgId } },
          body: { seats },
        }),
      ),
    onSuccess: () => invalidateBilling(queryClient, orgId),
  });
}

export function useSetAddOn(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      addOnKey: string;
      status: 'ENABLED' | 'DISABLED';
    }): Promise<AddOnItemDto> =>
      unwrap(
        await apiClient.PUT('/orgs/{orgId}/billing/add-ons/{addOnKey}', {
          params: { path: { orgId, addOnKey: input.addOnKey } },
          body: { status: input.status },
        }),
      ),
    onSuccess: () => invalidateBilling(queryClient, orgId),
  });
}

function invalidateBilling(queryClient: ReturnType<typeof useQueryClient>, orgId: string): void {
  for (const key of Object.values(KEYS)) {
    void queryClient.invalidateQueries({ queryKey: [key, orgId] });
  }
}

/** INR (paise → rupees) currency formatting for the billing surfaces. */
export function formatInr(minor: number, locale: string): string {
  return new Intl.NumberFormat(locale === 'hi' ? 'hi-IN' : 'en-IN', {
    style: 'currency',
    currency: 'INR',
  }).format(minor / 100);
}

export const billingQueryKeys = KEYS;
