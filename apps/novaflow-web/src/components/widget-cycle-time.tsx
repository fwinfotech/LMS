import { useQuery } from '@tanstack/react-query';

import { useClient, useSession } from '../lib/runtime-context';
import { theme } from '../theme';
import { WidgetFrame } from './widget-frame';

const big = { fontSize: 22, fontVariantNumeric: 'tabular-nums' } as const;
const muted = { color: theme.muted, fontSize: 11 } as const;

/** 049 cycle-time widget (T031). Selection-aware; degrades gracefully when unavailable (FR-009/FR-024). */
export function WidgetCycleTime({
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
  const { data, error } = useQuery({
    queryKey: ['widget-cycle-time', workspaceId, applies && selection.length > 0 ? selection : null],
    enabled: workspaceId !== null,
    queryFn: () => client.getAnalyticsSummary({ metrics: ['cycleTime'] }),
  });
  const cycle = data?.cycleTime && data.cycleTime.count > 0 ? data.cycleTime : null;
  return (
    <WidgetFrame title={title} notApplicable={selection.length > 0 && !applies} unavailable={!!error} actions={actions}>
      {cycle ? (
        <div style={{ display: 'flex', gap: 16 }}>
          {(['p50', 'p85', 'p95'] as const).map((k) => (
            <div key={k}>
              <div style={muted}>{k.toUpperCase()}</div>
              <div style={big}>{cycle[k].toFixed(1)}</div>
            </div>
          ))}
        </div>
      ) : (
        <div style={muted}>No completed tasks yet.</div>
      )}
    </WidgetFrame>
  );
}
