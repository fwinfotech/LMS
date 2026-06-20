import { buildTable, type Collection, type ColumnDef, type FilterState, type SortSpec } from '@novaflow/view-blocks';
import { useState } from 'react';
import { useIntl } from 'react-intl';

import { useNodes } from '../hooks/use-nodes';
import { useSelection } from '../store/selection';
import { theme } from '../theme';
import { EmptyState } from '../ui';
import { ErrorBanner, Loading } from './status';

const COLUMNS: ColumnDef[] = [
  { key: 'title', header: 'Title' },
  { key: 'status', header: 'Status' },
  { key: 'priority', header: 'Priority' },
  { key: 'estimate', header: 'Estimate' },
];

const th: React.CSSProperties = { textAlign: 'left', padding: '8px 10px', color: theme.muted, fontSize: 12, cursor: 'pointer' };
const td: React.CSSProperties = { padding: '8px 10px', borderTop: `1px solid ${theme.border}`, fontSize: 13 };

/** Sortable table of nodes for the active collection. */
export function TableView({ collection = 'tasks', filters, rawQuery }: { collection?: Collection; filters?: FilterState; rawQuery?: string } = {}) {
  const { data, isLoading, error } = useNodes(collection, filters, rawQuery);
  const [sort, setSort] = useState<SortSpec | undefined>(undefined);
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
          title={intl.formatMessage({ id: 'empty.table.title' })}
          body={intl.formatMessage({ id: 'empty.table.body' })}
        />
      </div>
    );

  const view = buildTable(data, COLUMNS, sort);
  const toggleSort = (field: string) =>
    setSort((s) => ({ field, dir: s?.field === field && s.dir === 'asc' ? 'desc' : 'asc' }));

  return (
    <div style={{ padding: 16 }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', background: theme.panel, borderRadius: 10, overflow: 'hidden' }}>
        <thead>
          <tr>
            {view.columns.map((c) => (
              <th key={c.key} style={th} onClick={() => toggleSort(c.field ?? c.key)}>
                {c.header}
                {sort?.field === (c.field ?? c.key) ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {view.rows.map((row) => (
            <tr
              key={row.id}
              aria-selected={selection.has(row.id)}
              onClick={() => toggleSelect(row.id)}
              style={{ cursor: 'pointer', background: selection.has(row.id) ? theme.accent : undefined }}
            >
              {view.columns.map((c) => (
                <td key={c.key} style={td}>
                  {row.cells[c.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
