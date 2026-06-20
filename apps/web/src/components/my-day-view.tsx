import { myDay, type MyDaySections, type ViewNode } from '@novaflow/view-blocks';
import { useIntl } from 'react-intl';

import { useNodes } from '../hooks/use-nodes';
import { card, theme } from '../theme';
import { EmptyState } from '../ui';
import { ErrorBanner, Loading } from './status';

const title = (n: ViewNode): string => (typeof n.properties['title'] === 'string' ? n.properties['title'] : '(untitled)');

const SECTIONS: Array<{ key: keyof MyDaySections; label: string; color: string }> = [
  { key: 'overdue', label: 'Overdue', color: theme.danger },
  { key: 'today', label: 'Today', color: theme.accent },
  { key: 'upcoming', label: 'Upcoming', color: theme.muted },
  { key: 'noDate', label: 'No date', color: theme.muted },
];

/** "My Day": tasks bucketed by due date relative to today (PRD §16). */
export function MyDayView() {
  const { data, isLoading, error } = useNodes('tasks');
  const intl = useIntl();
  if (isLoading) return <Loading label={intl.formatMessage({ id: 'state.loading' })} />;
  if (error) return <ErrorBanner error={error} />;

  const sections = myDay(data ?? [], Date.now());
  const isEmpty = !data || data.length === 0;
  if (isEmpty)
    return (
      <div style={{ padding: 16 }}>
        <EmptyState
          kind="no-data"
          title={intl.formatMessage({ id: 'empty.myDay.title' })}
          body={intl.formatMessage({ id: 'empty.myDay.body' })}
        />
      </div>
    );

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {SECTIONS.map(({ key, label, color }) => (
        <section key={key}>
          <h4 style={{ color, fontSize: 13, margin: '0 0 6px' }}>
            {label} <span style={{ color: theme.muted }}>{sections[key].length}</span>
          </h4>
          {sections[key].length === 0 ? (
            <div style={{ color: theme.muted, fontSize: 12 }}>—</div>
          ) : (
            sections[key].map((n) => (
              <article key={n.id} style={card}>
                {title(n)}
              </article>
            ))
          )}
        </section>
      ))}
    </div>
  );
}
