import { buildTimeline, type Collection, type FilterState } from '@novaflow/view-blocks';
import { useIntl } from 'react-intl';

import { useNodes } from '../hooks/use-nodes';
import { currentMonth, monthRange } from '../lib/dates';
import { useSelection } from '../store/selection';
import { theme } from '../theme';
import { EmptyState } from '../ui';
import { ErrorBanner, Loading } from './status';

const title = (props: Record<string, unknown>): string =>
  typeof props['title'] === 'string' ? props['title'] : '(untitled)';

/** Horizontal timeline of nodes across the current month, by start/due. */
export function TimelineView({ collection = 'tasks', filters, rawQuery }: { collection?: Collection; filters?: FilterState; rawQuery?: string } = {}) {
  const { data, isLoading, error } = useNodes(collection, filters, rawQuery);
  const selection = useSelection((s) => s.selection);
  const toggleSelect = useSelection((s) => s.toggle);
  const intl = useIntl();
  if (isLoading) return <Loading label={intl.formatMessage({ id: 'state.loading' })} />;
  if (error) return <ErrorBanner error={error} />;
  if (!data || data.length === 0)
    return (
      <div style={{ padding: 16 }}>
        <EmptyState
          kind="no-data"
          title={intl.formatMessage({ id: 'empty.timeline.title' })}
          body={intl.formatMessage({ id: 'empty.timeline.body' })}
        />
      </div>
    );

  const { year, month } = currentMonth();
  const view = buildTimeline(data, { startField: 'start', endField: 'due', range: monthRange(year, month) });

  return (
    <div style={{ padding: 16 }}>
      <h3 style={{ color: theme.muted, fontSize: 13, margin: '0 0 12px' }}>
        {year}-{String(month).padStart(2, '0')}
      </h3>
      {view.bars.map((bar) => (
        <div
          key={bar.id}
          aria-selected={selection.has(bar.id)}
          onClick={() => toggleSelect(bar.id)}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            marginBottom: 6,
            cursor: 'pointer',
            outline: selection.has(bar.id) ? `2px solid ${theme.accent}` : undefined,
          }}
        >
          <span style={{ width: 160, fontSize: 12, color: theme.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {title(bar.node.properties)}
          </span>
          <div style={{ position: 'relative', flex: 1, height: 14, background: theme.panel, borderRadius: 7 }}>
            <div
              style={{
                position: 'absolute',
                left: `${bar.offset * 100}%`,
                width: `${Math.max(bar.length * 100, 1.5)}%`,
                top: 0,
                bottom: 0,
                background: theme.accent,
                borderRadius: 7,
              }}
            />
          </div>
        </div>
      ))}
      {view.unscheduled.length > 0 && (
        <p style={{ color: theme.muted, fontSize: 12 }}>{view.unscheduled.length} unscheduled</p>
      )}
    </div>
  );
}
