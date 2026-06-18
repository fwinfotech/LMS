import { buildKanban } from '@novaflow/view-blocks';

import { useNodes } from '../hooks/use-nodes';
import { card, STATUS_COLOR, theme } from '../theme';
import { Empty, ErrorBanner, Loading } from './status';

export const TASK_STATUSES = ['open', 'in_progress', 'blocked', 'done'];

const title = (props: Record<string, unknown>): string =>
  typeof props['title'] === 'string' ? props['title'] : '(untitled)';

/** Kanban board of Task nodes grouped by status. */
export function BoardView() {
  const { data, isLoading, error } = useNodes('tasks');
  if (isLoading) return <Loading label="Loading board…" />;
  if (error) return <ErrorBanner error={error} />;

  const view = buildKanban(data ?? [], { groupBy: 'status', columns: TASK_STATUSES });
  const total = view.columns.reduce((n, c) => n + c.cards.length, 0);
  if (total === 0) return <Empty label="No tasks yet. Create one in the sync-server to see it here." />;

  return (
    <div style={{ display: 'flex', gap: 12, padding: 16, overflowX: 'auto', alignItems: 'flex-start' }}>
      {view.columns.map((col) => (
        <section
          key={col.key}
          style={{ background: theme.panel, border: `1px solid ${theme.border}`, borderRadius: 10, padding: 10, minWidth: 220 }}
        >
          <header style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
            <span style={{ color: STATUS_COLOR[col.key] ?? theme.text, fontSize: 13, fontWeight: 600 }}>{col.label}</span>
            <span style={{ color: theme.muted, fontSize: 12 }}>{col.cards.length}</span>
          </header>
          {col.cards.map((node) => (
            <article key={node.id} style={card}>
              {title(node.properties)}
            </article>
          ))}
        </section>
      ))}
    </div>
  );
}
