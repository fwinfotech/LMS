import type {
  BillingSubscription,
  Connector,
  Entitlements,
  MarketplacePackage,
  PlanTier,
  UsageReport,
  WebhookDelivery,
  WebhookEndpoint,
} from '@repo/novaflow-api-client';
import {
  useMutation,
  type UseMutationResult,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';

import { useClient, useSession } from '../lib/runtime-context';

/**
 * 060 monetization & ecosystem TanStack Query hooks. Every query is keyed by the ACTIVE workspace so a
 * workspace switch purges the cache (Art. II); mutations invalidate the relevant keys so the UI
 * reflects server state without a restart. Errors are surfaced so pages render a banner, never a blank
 * screen (Art. IX).
 */
function useWs(): string | null {
  return useSession((s) => s.auth?.workspaceId ?? null);
}

// --- billing (US1) ---
export function useBilling(): UseQueryResult<BillingSubscription> {
  const client = useClient();
  const ws = useWs();
  return useQuery({ queryKey: ['billing', ws], enabled: ws !== null, queryFn: () => client.getBilling() });
}

export function useSubscribe(): UseMutationResult<BillingSubscription, unknown, { planTier: PlanTier; seats?: number }> {
  const client = useClient();
  const qc = useQueryClient();
  const ws = useWs();
  return useMutation({
    mutationFn: (v) => client.subscribe(v.planTier, v.seats),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['billing', ws] });
      void qc.invalidateQueries({ queryKey: ['entitlements', ws] });
    },
  });
}

export function useChangePlan(): UseMutationResult<BillingSubscription, unknown, { planTier: PlanTier; seats?: number }> {
  const client = useClient();
  const qc = useQueryClient();
  const ws = useWs();
  return useMutation({
    mutationFn: (v) => client.changePlan(v.planTier, v.seats),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['billing', ws] });
      void qc.invalidateQueries({ queryKey: ['entitlements', ws] });
    },
  });
}

export function useCancelSubscription(): UseMutationResult<BillingSubscription, unknown, void> {
  const client = useClient();
  const qc = useQueryClient();
  const ws = useWs();
  return useMutation({
    mutationFn: () => client.cancelSubscription(),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['billing', ws] }),
  });
}

// --- entitlements + usage (US2/US3) ---
export function useEntitlements(): UseQueryResult<Entitlements> {
  const client = useClient();
  const ws = useWs();
  return useQuery({ queryKey: ['entitlements', ws], enabled: ws !== null, queryFn: () => client.getEntitlements() });
}

export function useUsage(period?: string): UseQueryResult<UsageReport> {
  const client = useClient();
  const ws = useWs();
  return useQuery({ queryKey: ['usage', ws, period ?? null], enabled: ws !== null, queryFn: () => client.getUsage(period) });
}

// --- webhooks (US4) ---
export function useWebhooks(): UseQueryResult<WebhookEndpoint[]> {
  const client = useClient();
  const ws = useWs();
  return useQuery({ queryKey: ['webhooks', ws], enabled: ws !== null, queryFn: () => client.listWebhooks() });
}

export function useWebhookDeliveries(id: string | null): UseQueryResult<WebhookDelivery[]> {
  const client = useClient();
  const ws = useWs();
  return useQuery({ queryKey: ['webhook-deliveries', ws, id], enabled: ws !== null && id !== null, queryFn: () => client.listWebhookDeliveries(id!) });
}

export function useCreateWebhook(): UseMutationResult<WebhookEndpoint, unknown, { url: string; events: string[] }> {
  const client = useClient();
  const qc = useQueryClient();
  const ws = useWs();
  return useMutation({
    mutationFn: (v) => client.createWebhook(v.url, v.events),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['webhooks', ws] }),
  });
}

export function useSetWebhookState(): UseMutationResult<WebhookEndpoint, unknown, { id: string; state: 'disable' | 'enable' | 'rotate' }> {
  const client = useClient();
  const qc = useQueryClient();
  const ws = useWs();
  return useMutation({
    mutationFn: (v) => client.setWebhookState(v.id, v.state),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['webhooks', ws] }),
  });
}

// --- connectors (US5) ---
export function useConnectors(): UseQueryResult<Connector[]> {
  const client = useClient();
  const ws = useWs();
  return useQuery({ queryKey: ['connectors', ws], enabled: ws !== null, queryFn: () => client.listConnectors() });
}

export function useCreateConnector(): UseMutationResult<Connector, unknown, { provider: string; credential: string; config?: Record<string, unknown> }> {
  const client = useClient();
  const qc = useQueryClient();
  const ws = useWs();
  return useMutation({
    mutationFn: (v) => client.createConnector(v.provider, v.credential, v.config),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['connectors', ws] }),
  });
}

export function useSyncConnector(): UseMutationResult<{ status: string; nodesUpserted: number; edgesUpserted: number }, unknown, string> {
  const client = useClient();
  const qc = useQueryClient();
  const ws = useWs();
  return useMutation({
    mutationFn: (id) => client.syncConnector(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['connectors', ws] }),
  });
}

// --- marketplace (US6) ---
export function usePackages(): UseQueryResult<MarketplacePackage[]> {
  const client = useClient();
  const ws = useWs();
  return useQuery({ queryKey: ['packages', ws], enabled: ws !== null, queryFn: () => client.listPackages() });
}

export function useInstallPackage(): UseMutationResult<{ installationId: string; contributedDomains: string[]; effectiveEgress: string[] }, unknown, string> {
  const client = useClient();
  const qc = useQueryClient();
  const ws = useWs();
  return useMutation({
    mutationFn: (packageId) => client.installPackage(packageId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['packages', ws] });
      void qc.invalidateQueries({ queryKey: ['entitlements', ws] });
    },
  });
}

export function useUninstallPackage(): UseMutationResult<{ removedDomains: string[]; effectiveEgress: string[] }, unknown, string> {
  const client = useClient();
  const qc = useQueryClient();
  const ws = useWs();
  return useMutation({
    mutationFn: (installationId) => client.uninstallPackage(installationId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['packages', ws] }),
  });
}
