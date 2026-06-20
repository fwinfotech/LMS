import { buildTable, type ColumnDef, type SortSpec } from '@novaflow/view-blocks';
import { useState } from 'react';
import { useIntl } from 'react-intl';

import { useNodes } from '../hooks/use-nodes';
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

/** Sortable table of Task nodes. */
export function TableView() {
  const { data, isLoading, error } = useNodes('tasks');
  const [sort, setSort] = useState<SortSpec | undefined>(undefined);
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
            <tr key={row.id}>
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
