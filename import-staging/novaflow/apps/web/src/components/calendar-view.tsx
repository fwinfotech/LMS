import { buildCalendar, type Collection, type FilterState } from '@novaflow/view-blocks';
import { useIntl } from 'react-intl';

import { useNodes } from '../hooks/use-nodes';
import { currentMonth } from '../lib/dates';
import { theme } from '../theme';
import { EmptyState } from '../ui';
import { ErrorBanner, Loading } from './status';

/** Month calendar bucketing nodes by due date. */
export function CalendarView({ collection = 'tasks', filters, rawQuery }: { collection?: Collection; filters?: FilterState; rawQuery?: string } = {}) {
  const { data, isLoading, error } = useNodes(collection, filters, rawQuery);
  const intl = useIntl();
  if (isLoading) return <Loading label={intl.formatMessage({ id: 'state.loading' })} />;
  if (error) return <ErrorBanner error={error} />;
  if (!data || data.length === 0)
    return (
      <div style={{ padding: 16 }}>
        <EmptyState
          kind="no-data"
          title={intl.formatMessage({ id: 'empty.calendar.title' })}
          body={intl.formatMessage({ id: 'empty.calendar.body' })}
        />
      </div>
    );

  const { year, month } = currentMonth();
  const view = buildCalendar(data, { dateField: 'due', year, month });

  return (
    <div style={{ padding: 16 }}>
      <h3 style={{ color: theme.muted, fontSize: 13, margin: '0 0 12px' }}>
        {year}-{String(month).padStart(2, '0')}
      </h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 6 }}>
        {view.days.map((day) => (
          <div
            key={day.date}
            style={{ background: theme.panel, border: `1px solid ${theme.border}`, borderRadius: 6, minHeight: 64, padding: 6 }}
          >
            <div style={{ color: theme.muted, fontSize: 11 }}>{day.day}</div>
            {day.nodes.map((node) => (
              <div key={node.id} style={{ background: theme.accent, color: theme.accentText, borderRadius: 4, padding: '2px 4px', fontSize: 11, marginTop: 3 }}>
                {typeof node.properties['title'] === 'string' ? node.properties['title'] : '(untitled)'}
              </div>
            ))}
          </div>
        ))}
      </div>
      {view.undated.length > 0 && <p style={{ color: theme.muted, fontSize: 12 }}>{view.undated.length} undated</p>}
    </div>
  );
}
