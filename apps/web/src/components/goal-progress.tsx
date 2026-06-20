import { buildGoalProgress } from '@novaflow/view-blocks';
import { useQuery } from '@tanstack/react-query';

import { useClient, useSession } from '../lib/runtime-context';
import { theme } from '../theme';
import { ErrorBanner, Loading } from './status';

/**
 * Derived Goal/OKR progress bar (046 US2). The percentage is computed SERVER-SIDE as a downstream
 * roll-up and fetched via the typed client; the view-model (percent + done label + explainability) is
 * built by the shared `view-blocks` selector. Thin presentation only (Principle X). On error it
 * renders a banner, never a blank screen (Art. IX).
 */
export function GoalProgress({ goalId }: { goalId: string }) {
  const client = useClient();
  const workspaceId = useSession((s) => s.auth?.workspaceId ?? null);
  const { data, isLoading, error } = useQuery({
    queryKey: ['goal-progress', workspaceId, goalId],
    enabled: workspaceId !== null,
    queryFn: () => client.goalProgress(goalId),
  });

  if (isLoading) return <Loading label="Loading goal progress…" />;
  if (error) return <ErrorBanner error={error} />;
  if (!data) return <Loading label="Loading goal progress…" />;

  const view = buildGoalProgress(data);

  return (
    <div style={{ color: theme.text, padding: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
        <span>{view.empty ? 'No tracked work yet' : view.label}</span>
        <span style={{ fontVariantNumeric: 'tabular-nums' }}>{view.percent}%</span>
      </div>
      <div style={{ height: 10, background: theme.border, borderRadius: 6, marginTop: 6, overflow: 'hidden' }}>
        <div
          aria-label="progress"
          style={{ width: `${view.percent}%`, height: '100%', background: theme.accent }}
        />
      </div>
      {!view.empty && (
        <div style={{ color: theme.muted, fontSize: 11, marginTop: 6 }}>
          {view.contributingNodeIds.length} contributing item
          {view.contributingNodeIds.length === 1 ? '' : 's'}
        </div>
      )}
    </div>
  );
}
