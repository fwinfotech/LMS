import { readComparable, readString, type ViewNode } from './types';

export interface ColumnDef {
  /** Stable column id. */
  key: string;
  header: string;
  /** Node field to read ('id', 'type', or a property name). Defaults to `key`. */
  field?: string;
}

export interface TableRow {
  id: string;
  node: ViewNode;
  cells: Record<string, string>;
}

export interface SortSpec {
  field: string;
  dir: 'asc' | 'desc';
}

export interface TableView {
  columns: ColumnDef[];
  rows: TableRow[];
}

/**
 * Project nodes into table rows over the declared columns, optionally sorted. Sorting is stable and
 * total (undefined sorts last); the row set is always a permutation of the input — no node is dropped
 * or duplicated.
 */
export function buildTable(
  nodes: readonly ViewNode[],
  columns: readonly ColumnDef[],
  sort?: SortSpec,
): TableView {
  const cols = columns.map((c) => ({ ...c, field: c.field ?? c.key }));

  let ordered = nodes.slice();
  if (sort) {
    const { field, dir } = sort;
    const sign = dir === 'asc' ? 1 : -1;
    ordered = ordered
      .map((node, i) => ({ node, i }))
      .sort((a, b) => {
        const av = readComparable(a.node, field);
        const bv = readComparable(b.node, field);
        if (av === bv) return a.i - b.i; // stable
        if (av === undefined) return 1; // undefined always last, regardless of dir
        if (bv === undefined) return -1;
        return av < bv ? -sign : sign;
      })
      .map((x) => x.node);
  }

  const rows: TableRow[] = ordered.map((node) => {
    const cells: Record<string, string> = {};
    for (const c of cols) cells[c.key] = readString(node, c.field) ?? '';
    return { id: node.id, node, cells };
  });

  return { columns: cols, rows };
}
