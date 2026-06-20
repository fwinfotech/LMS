import {
  closestCorners,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { buildKanban, type Collection, type FilterState, type ViewNode } from '@novaflow/view-blocks';
import { type FormEvent, useState } from 'react';
import { useIntl } from 'react-intl';

import { useCreateNode, useUpdateNode } from '../hooks/use-node';
import { useNodes } from '../hooks/use-nodes';
import { useSelection } from '../store/selection';
import { STATUS_COLOR } from '../theme';
import { Card, EmptyState, Input, Stack, t, Text, useAnnounce } from '../ui';
import { dropTarget, type RankedCard } from './board-actions';
import { ErrorBanner, Loading } from './status';

export const TASK_STATUSES = ['open', 'in_progress', 'blocked', 'done'];

const title = (props: Record<string, unknown>): string =>
  typeof props['title'] === 'string' ? props['title'] : '(untitled)';

const readStr = (props: Record<string, unknown>, key: string): string | null =>
  typeof props[key] === 'string' ? (props[key] as string) : null;

const rankOf = (n: ViewNode): string | null => readStr(n.properties, 'rank');

/** Sort a column's cards by their fractional rank (cards without a rank keep their query order, last). */
function ordered(cards: readonly ViewNode[]): ViewNode[] {
  return [...cards].sort((a, b) => {
    const ra = rankOf(a);
    const rb = rankOf(b);
    if (ra === null && rb === null) return 0;
    if (ra === null) return 1;
    if (rb === null) return -1;
    return ra < rb ? -1 : ra > rb ? 1 : 0;
  });
}

/**
 * Kanban board with real pointer/touch/keyboard drag-and-drop (US1). A drop resolves to exactly one
 * { status, rank } (dropTarget / DROP-SINGLE-TARGET) and writes through the existing collaborative
 * write path with an optimistic update + revert-on-rejection (FR-004/FR-005). The legacy arrow
 * buttons are gone — the keyboard sensor is the keyboard equivalent (FR-003/FR-007). Pickup / target /
 * drop / cancel are announced to assistive technology (FR-006); transitions honor reduced-motion.
 */
export function BoardView({ collection = 'tasks', filters, rawQuery }: { collection?: Collection; filters?: FilterState; rawQuery?: string } = {}) {
  const { data, isLoading, error } = useNodes(collection, filters, rawQuery);
  const update = useUpdateNode();
  const intl = useIntl();
  const announce = useAnnounce();
  const [moveError, setMoveError] = useState<string | null>(null);
  const selection = useSelection((s) => s.selection);
  const toggleSelect = useSelection((s) => s.toggle);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  if (isLoading) return <Loading label={intl.formatMessage({ id: 'state.loading' })} />;
  if (error) return <ErrorBanner error={error} />;

  const nodes = data ?? [];
  const view = buildKanban(nodes, { groupBy: 'status', columns: TASK_STATUSES });
  const columns = view.columns.map((c) => ({ ...c, cards: ordered(c.cards) }));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const statusOf = (id: string): string => readStr(byId.get(id)?.properties ?? {}, 'status') ?? '';

  const hasAny = nodes.length > 0;

  async function onDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over) {
      announce(intl.formatMessage({ id: 'dnd.cancelled' }), true);
      return;
    }
    const activeId = String(active.id);
    // The drop target is either a column droppable (id = status) or a card (id = node id in a column).
    const overId = String(over.id);
    const targetStatus = TASK_STATUSES.includes(overId) ? overId : statusOf(overId);
    const col = columns.find((c) => c.key === targetStatus);
    if (!col) {
      announce(intl.formatMessage({ id: 'dnd.cancelled' }), true);
      return;
    }
    const siblings: RankedCard[] = col.cards
      .filter((c) => c.id !== activeId)
      .map((c) => ({ id: c.id, rank: rankOf(c) }));
    const overIndex = col.cards.findIndex((c) => c.id === overId);
    const dropIndex = overIndex === -1 ? siblings.length : Math.min(overIndex, siblings.length);

    const result = dropTarget(targetStatus, siblings, dropIndex, TASK_STATUSES);
    if (!result) {
      announce(intl.formatMessage({ id: 'dnd.cancelled' }), true);
      return;
    }

    setMoveError(null);
    announce(intl.formatMessage({ id: 'dnd.dropped' }, { target: col.label }), true);
    try {
      await update.mutateAsync({ id: activeId, properties: { status: result.status, rank: result.rank } });
    } catch {
      // Optimistic revert: react-query re-fetch restores origin; surface a typed localized banner.
      setMoveError(intl.formatMessage({ id: 'dnd.moveFailed' }));
      announce(intl.formatMessage({ id: 'dnd.moveFailed' }), true);
    }
  }

  return (
    <Stack gap={3} style={{ padding: t.space4 }}>
      {moveError && <ErrorBanner error={new Error(moveError)} />}
      {!hasAny ? (
        <EmptyState
          kind="no-data"
          title={intl.formatMessage({ id: 'empty.board.title' })}
          body={intl.formatMessage({ id: 'empty.board.body' })}
        />
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCorners}
          onDragStart={() => announce(intl.formatMessage({ id: 'dnd.pickup' }), true)}
          onDragEnd={(e) => void onDragEnd(e)}
          onDragCancel={() => announce(intl.formatMessage({ id: 'dnd.cancelled' }), true)}
        >
          <div style={{ display: 'flex', gap: t.space3, overflowX: 'auto', alignItems: 'flex-start' }}>
            {columns.map((col) => (
              <Column
                key={col.key}
                id={col.key}
                label={
                  TASK_STATUSES.includes(col.key)
                    ? intl.formatMessage({ id: `status.${col.key}` })
                    : col.label
                }
                count={col.cards.length}
              >
                <SortableContext items={col.cards.map((c) => c.id)} strategy={verticalListSortingStrategy}>
                  {col.cards.map((node) => (
                    <BoardCard
                      key={node.id}
                      node={node}
                      selected={selection.has(node.id)}
                      onSelect={() => toggleSelect(node.id)}
                    />
                  ))}
                </SortableContext>
                {TASK_STATUSES.includes(col.key) && <QuickAdd status={col.key} />}
              </Column>
            ))}
          </div>
        </DndContext>
      )}
    </Stack>
  );
}

function Column({ id, label, count, children }: { id: string; label: string; count: number; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <section
      ref={setNodeRef}
      aria-label={label}
      style={{
        background: t.surface,
        border: `1px solid ${isOver ? t.accent : t.border}`,
        borderRadius: t.radiusLg,
        padding: t.space3,
        minWidth: '14rem',
        flex: '0 0 auto',
      }}
    >
      <header style={{ display: 'flex', justifyContent: 'space-between', marginBottom: t.space2 }}>
        <Text weight={600} style={{ color: STATUS_COLOR[id] ?? t.text }}>
          {label}
        </Text>
        <Text tone="muted" size="xs">
          {count}
        </Text>
      </header>
      {children}
    </section>
  );
}

function BoardCard({ node, selected, onSelect }: { node: ViewNode; selected?: boolean; onSelect?: () => void }) {
  const intl = useIntl();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: node.id });
  const label = title(node.properties);
  const reduceMotion =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  return (
    <Card
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      onClick={onSelect}
      aria-roledescription={intl.formatMessage({ id: 'nav.board' })}
      aria-label={label}
      style={{
        marginBottom: t.space2,
        cursor: 'grab',
        opacity: isDragging ? 0.5 : 1,
        outline: selected ? `2px solid ${t.accent}` : undefined,
        transform: CSS.Transform.toString(transform),
        transition: reduceMotion ? undefined : transition,
      }}
    >
      {label}
    </Card>
  );
}

function QuickAdd({ status }: { status: string }) {
  const create = useCreateNode();
  const intl = useIntl();
  const [value, setValue] = useState('');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!value) return;
    create.mutate({ type: 'Task', properties: { title: value, status } });
    setValue('');
  };

  return (
    <form onSubmit={submit} style={{ marginTop: t.space2 }}>
      <Input
        aria-label={intl.formatMessage({ id: 'board.addTask' })}
        placeholder={`+ ${intl.formatMessage({ id: 'board.addTask' })}`}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        style={{ width: '100%' }}
      />
    </form>
  );
}
