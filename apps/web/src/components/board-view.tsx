import { buildKanban, type ViewNode } from '@novaflow/view-blocks';
import { type FormEvent, useState } from 'react';

import { useCreateNode, useUpdateNode } from '../hooks/use-node';
import { useNodes } from '../hooks/use-nodes';
import { card, input, STATUS_COLOR, theme } from '../theme';
import { moveTarget } from './board-actions';
import { ErrorBanner, Loading } from './status';

export const TASK_STATUSES = ['open', 'in_progress', 'blocked', 'done'];

const title = (props: Record<string, unknown>): string =>
  typeof props['title'] === 'string' ? props['title'] : '(untitled)';

/** Kanban board of Task nodes grouped by status, with inline status moves and per-column quick-add. */
export function BoardView() {
  const { data, isLoading, error } = useNodes('tasks');
  const update = useUpdateNode();
  if (isLoading) return <Loading label="Loading board…" />;
  if (error) return <ErrorBanner error={error} />;

  const view = buildKanban(data ?? [], { groupBy: 'status', columns: TASK_STATUSES });

  return (
    <div style={{ display: 'flex', gap: 12, padding: 16, overflowX: 'auto', alignItems: 'flex-start' }}>
      {view.columns.map((col) => (
        <section
          key={col.key}
          style={{ background: theme.panel, border: `1px solid ${theme.border}`, borderRadius: 10, padding: 10, minWidth: 230 }}
        >
          <header style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
            <span style={{ color: STATUS_COLOR[col.key] ?? theme.text, fontSize: 13, fontWeight: 600 }}>{col.label}</span>
            <span style={{ color: theme.muted, fontSize: 12 }}>{col.cards.length}</span>
          </header>
          {col.cards.map((node) => (
            <BoardCard
              key={node.id}
              node={node}
              columnKey={col.key}
              onMove={(target) => update.mutate({ id: node.id, properties: { status: target } })}
            />
          ))}
          {TASK_STATUSES.includes(col.key) && <QuickAdd status={col.key} />}
        </section>
      ))}
    </div>
  );
}

function BoardCard({ node, columnKey, onMove }: { node: ViewNode; columnKey: string; onMove: (target: string) => void }) {
  const label = title(node.properties);
  const left = moveTarget(columnKey, -1, TASK_STATUSES);
  const right = moveTarget(columnKey, 1, TASK_STATUSES);
  const btn = { background: theme.panelAlt, color: theme.muted, border: `1px solid ${theme.border}`, borderRadius: 4, cursor: 'pointer', fontSize: 11, padding: '1px 6px' } as const;

  return (
    <article style={card}>
      <div>{label}</div>
      <div style={{ display: 'flex', gap: 4, marginTop: 6 }}>
        <button type="button" aria-label={`Move "${label}" left`} disabled={!left} style={btn} onClick={() => left && onMove(left)}>
          ◀
        </button>
        <button type="button" aria-label={`Move "${label}" right`} disabled={!right} style={btn} onClick={() => right && onMove(right)}>
          ▶
        </button>
      </div>
    </article>
  );
}

function QuickAdd({ status }: { status: string }) {
  const create = useCreateNode();
  const [value, setValue] = useState('');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!value) return;
    create.mutate({ type: 'Task', properties: { title: value, status } });
    setValue('');
  };

  return (
    <form onSubmit={submit} style={{ marginTop: 6 }}>
      <input
        aria-label={`Add task to ${status}`}
        placeholder="+ Add task"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        style={{ ...input, width: '100%', padding: '5px 8px', fontSize: 12 }}
      />
    </form>
  );
}
