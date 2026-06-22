import type {
  AddWidgetInput,
  Dashboard,
  ExportArtifact,
  ExportInput,
  MoveWidgetInput,
  UpdateDashboardInput,
} from '@repo/novaflow-api-client';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';

import { useClient, useSession } from '../lib/runtime-context';

/**
 * 049 dashboard data hooks (T022). Load/save dashboards through `@repo/novaflow-api-client` with TanStack
 * Query. The query key is scoped by workspace so each tenant caches separately and a workspace switch
 * purges it (WORKSPACE-PURGE). All writes go through the typed client methods (Constitution X).
 */
export function useDashboards(): UseQueryResult<Dashboard[]> {
  const client = useClient();
  const workspaceId = useSession((s) => s.auth?.workspaceId ?? null);
  return useQuery({
    queryKey: ['dashboards', workspaceId],
    enabled: workspaceId !== null,
    queryFn: (): Promise<Dashboard[]> => client.listDashboards(),
  });
}

export function useDashboard(id: string | null): UseQueryResult<Dashboard> {
  const client = useClient();
  const workspaceId = useSession((s) => s.auth?.workspaceId ?? null);
  return useQuery({
    queryKey: ['dashboard', workspaceId, id],
    enabled: workspaceId !== null && id !== null,
    queryFn: (): Promise<Dashboard> => client.getDashboard(id as string),
  });
}

/** Mutations against one dashboard; each invalidates the cached dashboard + list on success. */
export function useDashboardMutations(id: string) {
  const client = useClient();
  const qc = useQueryClient();
  const workspaceId = useSession((s) => s.auth?.workspaceId ?? null);
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['dashboard', workspaceId, id] });
    void qc.invalidateQueries({ queryKey: ['dashboards', workspaceId] });
  };

  return {
    rename: useMutation({
      mutationFn: (input: UpdateDashboardInput) => client.updateDashboard(id, input),
      onSuccess: invalidate,
    }),
    addWidget: useMutation({
      mutationFn: (input: AddWidgetInput) => client.addWidget(id, input),
      onSuccess: invalidate,
    }),
    removeWidget: useMutation({
      mutationFn: (widgetId: string) => client.removeWidget(id, widgetId),
      onSuccess: invalidate,
    }),
    moveWidget: useMutation({
      mutationFn: (args: { widgetId: string; input: MoveWidgetInput }) =>
        client.moveWidget(id, args.widgetId, args.input),
      onSuccess: invalidate,
    }),
    clone: useMutation({
      mutationFn: (opts?: { title?: string }) => client.cloneDashboard(id, opts),
      onSuccess: invalidate,
    }),
    share: useMutation({
      mutationFn: (recipient: string) => client.shareDashboard(id, recipient),
    }),
    exportDashboard: useMutation({
      mutationFn: (input: Omit<ExportInput, 'widgetId'>): Promise<ExportArtifact> =>
        client.exportDashboard(id, input),
    }),
    exportWidget: useMutation({
      mutationFn: (args: { widgetId: string; input: Omit<ExportInput, 'widgetId'> }): Promise<ExportArtifact> =>
        client.exportWidget(id, args.widgetId, args.input),
    }),
  };
}

/** Create a dashboard, invalidating the list. */
export function useCreateDashboard() {
  const client = useClient();
  const qc = useQueryClient();
  const workspaceId = useSession((s) => s.auth?.workspaceId ?? null);
  return useMutation({
    mutationFn: (title: string) => client.createDashboard({ title }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['dashboards', workspaceId] });
    },
  });
}
