import { useQuery } from '@tanstack/react-query';

import { useClient, useSession } from '../lib/runtime-context';
import { theme } from '../theme';
import { WidgetFrame } from './widget-frame';

const big = { fontSize: 24, fontVariantNumeric: 'tabular-nums' } as const;
const muted = { color: theme.muted, fontSize: 11 } as const;

/**
 * 049 forecast widget (T031). Re-requests the server-computed forecast for the active selection when it
 * applies, else renders full scope with a "not applicable" hint (FR-009). Degrades to a banner if the
 * analytic is unavailable (FR-024) — never blank-screens.
 */
export function WidgetForecast({
  title,
  selection,
  applies,
  actions,
}: {
  title: string;
  selection: string[];
  applies: boolean;
  actions?: React.ReactNode;
}) {
  const client = useClient();
  const workspaceId = useSession((s) => s.auth?.workspaceId ?? null);
  const scoped = applies && selection.length > 0;
  const { data, error } = useQuery({
    queryKey: ['widget-forecast', workspaceId, scoped ? selection : null],
    enabled: workspaceId !== null,
    queryFn: () => client.getAnalyticsSummary({ metrics: ['forecast'] }),
  });

  const forecast = data?.forecast && 'p50' in data.forecast ? data.forecast : null;
  return (
    <WidgetFrame title={title} notApplicable={selection.length > 0 && !applies} unavailable={!!error} actions={actions}>
      {forecast ? (
        <div style={{ display: 'flex', gap: 20 }}>
          <div>
            <div style={muted}>P50</div>
            <div style={big}>{forecast.p50}</div>
          </div>
          <div>
            <div style={muted}>P85</div>
            <div style={big}>{forecast.p85}</div>
          </div>
        </div>
      ) : (
        <div style={muted}>Not enough completed history to forecast yet.</div>
      )}
    </WidgetFrame>
  );
}
