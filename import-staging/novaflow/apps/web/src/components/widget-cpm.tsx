import { useQuery } from '@tanstack/react-query';

import { useClient, useSession } from '../lib/runtime-context';
import { theme } from '../theme';
import { WidgetFrame } from './widget-frame';

const muted = { color: theme.muted, fontSize: 11 } as const;

/** 049 CPM/critical-path widget (T031). Re-requests the schedule for the selection when applicable. */
export function WidgetCpm({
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
    queryKey: ['widget-cpm', workspaceId, scoped ? selection : null],
    enabled: workspaceId !== null,
    queryFn: () => client.getCpm(scoped ? { selection } : {}),
  });
  return (
    <WidgetFrame title={title} notApplicable={selection.length > 0 && !applies} unavailable={!!error} actions={actions}>
      {data ? (
        <div>
          <div style={muted}>Project duration</div>
          <div style={{ fontSize: 22, fontVariantNumeric: 'tabular-nums' }}>{data.duration}</div>
          <div style={muted}>{data.criticalPath.length} task(s) on the critical path</div>
        </div>
      ) : (
        <div style={muted}>No schedule available.</div>
      )}
    </WidgetFrame>
  );
}
