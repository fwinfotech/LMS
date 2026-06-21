import { describe, expect, it } from 'vitest';

import { buildTable } from './table';
import { n } from './test-support';

const COLS = [
  { key: 'title', header: 'Title' },
  { key: 'estimate', header: 'Est' },
];

describe('buildTable', () => {
  it('projects nodes to rows over the declared columns', () => {
    const view = buildTable([n('a', 'Task', { title: 'A', estimate: 3 })], COLS);
    expect(view.rows).toHaveLength(1);
    expect(view.rows[0]!.cells).toEqual({ title: 'A', estimate: '3' });
    expect(view.rows[0]!.id).toBe('a');
  });

  it('sorts ascending and descending', () => {
    const nodes = [n('a', 'Task', { estimate: 3 }), n('b', 'Task', { estimate: 1 }), n('c', 'Task', { estimate: 2 })];
    expect(buildTable(nodes, COLS, { field: 'estimate', dir: 'asc' }).rows.map((r) => r.id)).toEqual(['b', 'c', 'a']);
    expect(buildTable(nodes, COLS, { field: 'estimate', dir: 'desc' }).rows.map((r) => r.id)).toEqual(['a', 'c', 'b']);
  });

  it('sorts undefined values last regardless of direction, stably', () => {
    const nodes = [n('a', 'Task', {}), n('b', 'Task', { estimate: 5 }), n('c', 'Task', {})];
    const asc = buildTable(nodes, COLS, { field: 'estimate', dir: 'asc' }).rows.map((r) => r.id);
    expect(asc[0]).toBe('b');
    expect(asc.slice(1)).toEqual(['a', 'c']); // undefined preserve input order (stable)
    const desc = buildTable(nodes, COLS, { field: 'estimate', dir: 'desc' }).rows.map((r) => r.id);
    expect(desc[0]).toBe('b');
    expect(desc.slice(1)).toEqual(['a', 'c']);
  });

  it('never drops or duplicates a node', () => {
    const nodes = [n('a', 'Task', {}), n('b', 'Task', {}), n('c', 'Task', {})];
    const ids = buildTable(nodes, COLS, { field: 'title', dir: 'asc' }).rows.map((r) => r.id).sort();
    expect(ids).toEqual(['a', 'b', 'c']);
  });
});
