import { readString, type ViewNode } from './types';

/** Bucket key for nodes missing the group field. */
export const UNASSIGNED = '__unassigned__';

export interface KanbanColumn {
  key: string;
  label: string;
  cards: ViewNode[];
}

export interface KanbanView {
  groupBy: string;
  columns: KanbanColumn[];
}

export interface KanbanOptions {
  /** Property to group cards by (e.g. "status"). */
  groupBy: string;
  /** Known column values in display order (e.g. the task statuses). Shown even when empty. */
  columns?: string[];
  unassignedLabel?: string;
}

/**
 * Group nodes into Kanban columns by a property. Declared columns appear first (in order, even when
 * empty); values not in the declared set get their own appended columns; nodes missing the field land
 * in a trailing "unassigned" column. Every node lands in EXACTLY ONE column — see the PARTITION
 * invariant.
 */
export function buildKanban(nodes: readonly ViewNode[], options: KanbanOptions): KanbanView {
  const declared = options.columns ?? [];
  const declaredSet = new Set(declared);
  const colMap = new Map<string, KanbanColumn>();

  const ensure = (key: string, label: string): KanbanColumn => {
    let col = colMap.get(key);
    if (!col) {
      col = { key, label, cards: [] };
      colMap.set(key, col);
    }
    return col;
  };

  // Seed declared columns so they render in order even when empty.
  for (const c of declared) ensure(c, c);

  for (const node of nodes) {
    const value = readString(node, options.groupBy);
    if (value === undefined) ensure(UNASSIGNED, options.unassignedLabel ?? 'Unassigned').cards.push(node);
    else ensure(value, value).cards.push(node);
  }

  const columns: KanbanColumn[] = [];
  for (const c of declared) columns.push(colMap.get(c)!);
  for (const [key, col] of colMap) {
    if (!declaredSet.has(key) && key !== UNASSIGNED) columns.push(col);
  }
  const unassigned = colMap.get(UNASSIGNED);
  if (unassigned) columns.push(unassigned);

  return { groupBy: options.groupBy, columns };
}
