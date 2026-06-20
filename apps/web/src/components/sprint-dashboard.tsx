import { buildBurndown } from '@novaflow/view-blocks';
import { useQueries } from '@tanstack/react-query';

import { useClient, useSession } from '../lib/runtime-context';
import { theme } from '../theme';
import { ErrorBanner, Loading } from './status';

/**
 * Sprint dashboard (046 US4): a burndown chart + a "P85 finish K of N" forecast badge. The series and
 * forecast are computed server-side and fetched via the typed client; the chart view model (actual vs.
 * ideal line + badge) comes from the shared `view-blocks` `buildBurndown` selector. Banner on error.
 */
export function SprintDashboard({ sprintId }: { sprintId: string }) {
  const client = useClient();
  const workspaceId = useSession((s) => s.auth?.workspaceId ?? null);
  const [burndownQ, forecastQ] = useQueries({
    queries: [
      {
        queryKey: ['sprint-burndown', workspaceId, sprintId],
        enabled: workspaceId !== null,
        queryFn: () => client.sprint(sprintId, 'burndown'),
      },
      {
        queryKey: ['sprint-forecast', workspaceId, sprintId],
        enabled: workspaceId !== null,
        queryFn: () => client.sprint(sprintId, 'forecast'),
      },
    ],
  });

  if (burndownQ.isLoading || forecastQ.isLoading) return <Loading label="Loading sprint…" />;
  if (burndownQ.error) return <ErrorBanner error={burndownQ.error} />;
  if (forecastQ.error) return <ErrorBanner error={forecastQ.error} />;
  if (!burndownQ.data) return <Loading label="Loading sprint…" />;

  const view = buildBurndown(burndownQ.data, forecastQ.data);
  const maxRemaining = Math.max(1, ...view.points.map((p) => p.remaining));

  return (
    <div style={{ color: theme.text, padding: 16 }}>
      <div
        aria-label="forecast badge"
        style={{
          display: 'inline-block',
          background: view.insufficientData ? theme.panel : theme.accent,
          color: theme.text,
          border: `1px solid ${theme.border}`,
          borderRadius: 6,
          padding: '4px 10px',
          fontSize: 13,
          marginBottom: 12,
        }}
      >
        {view.forecastBadge}
      </div>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 3, height: 80 }}>
        {view.points.map((p) => (
          <div
            key={p.date}
            title={`${p.date}: ${p.remaining} remaining`}
            style={{
              flex: 1,
              height: `${(p.remaining / maxRemaining) * 100}%`,
              minHeight: 2,
              background: theme.accent,
              borderRadius: 2,
            }}
          />
        ))}
      </div>
    </div>
  );
}
