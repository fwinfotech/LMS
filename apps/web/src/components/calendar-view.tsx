import { buildCalendar } from '@novaflow/view-blocks';

import { useNodes } from '../hooks/use-nodes';
import { currentMonth } from '../lib/dates';
import { theme } from '../theme';
import { Empty, ErrorBanner, Loading } from './status';

/** Month calendar bucketing Task nodes by due date. */
export function CalendarView() {
  const { data, isLoading, error } = useNodes('tasks');
  if (isLoading) return <Loading label="Loading calendar…" />;
  if (error) return <ErrorBanner error={error} />;
  if (!data || data.length === 0) return <Empty label="No tasks with due dates." />;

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
              <div key={node.id} style={{ background: theme.accent, color: '#fff', borderRadius: 4, padding: '2px 4px', fontSize: 11, marginTop: 3 }}>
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
