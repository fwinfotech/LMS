import { describe, expect, it } from 'vitest';

import { parse } from './parser';

describe('parse', () => {
  it('parses the PRD example query', () => {
    const q = parse('tasks(filter: {assignee: me(), status: "open"}) sort: due asc render: kanban(columns: status)');
    expect(q.type).toBe('Task');
    expect(q.filters).toEqual([
      { field: 'assignee', op: 'eq', value: { kind: 'call', name: 'me' } },
      { field: 'status', op: 'eq', value: { kind: 'string', value: 'open' } },
    ]);
    expect(q.sort).toEqual({ field: 'due', direction: 'asc' });
    expect(q.render).toEqual({ renderer: 'kanban', options: { columns: 'status' } });
  });

  it('parses comparison operators and arrays (in)', () => {
    const q = parse('tasks(filter: {estimate: {gt: 3}, status: ["open", "blocked"]})');
    expect(q.filters[0]).toEqual({ field: 'estimate', op: 'gt', value: { kind: 'number', value: 3 } });
    expect(q.filters[1]).toEqual({
      field: 'status',
      op: 'in',
      value: [
        { kind: 'string', value: 'open' },
        { kind: 'string', value: 'blocked' },
      ],
    });
  });

  it('parses traversal and aggregation', () => {
    const q = parse('tasks(filter: {status: "open"}) ->depends_on-> tasks aggregate: count by status');
    // 046: traversals now carry direction (default 'out') + recursive (default false), additive.
    expect(q.traversals).toEqual([
      { edgeType: 'depends_on', targetType: 'Task', direction: 'out', recursive: false },
    ]);
    expect(q.aggregate).toEqual({ fn: 'count', by: 'status' });
  });

  it('defaults sort direction to asc and parses limit', () => {
    const q = parse('tasks() sort: title limit: 25');
    expect(q.sort).toEqual({ field: 'title', direction: 'asc' });
    expect(q.limit).toBe(25);
  });

  // --- 046 T009: recursive / reverse / depth traversal + post-traversal aggregate ---

  it('parses a forward recursive traversal', () => {
    const q = parse('goals ->part_of*-> tasks');
    expect(q.traversals).toEqual([
      { edgeType: 'part_of', targetType: 'Task', direction: 'out', recursive: true },
    ]);
  });

  it('parses a reverse single-hop traversal', () => {
    const q = parse('people <-assigned_to<- tasks');
    expect(q.traversals).toEqual([
      { edgeType: 'assigned_to', targetType: 'Task', direction: 'in', recursive: false },
    ]);
  });

  it('parses a reverse recursive traversal with a depth bound', () => {
    const q = parse('epics <-part_of*<- depth(2)');
    expect(q.traversals).toEqual([
      { edgeType: 'part_of', direction: 'in', recursive: true, depth: 2 },
    ]);
  });

  it('parses a reverse traversal then sum aggregate (workload shape)', () => {
    const q = parse('people <-assigned_to<- tasks aggregate: sum estimate');
    expect(q.traversals[0]).toMatchObject({ edgeType: 'assigned_to', direction: 'in' });
    expect(q.aggregate).toEqual({ fn: 'sum', field: 'estimate' });
  });

  it('rejects a mismatched closing arrow', () => {
    expect(() => parse('goals ->part_of<- tasks')).toThrow(/close the forward traversal/);
    expect(() => parse('goals <-part_of-> tasks')).toThrow(/close the reverse traversal/);
  });

  it('rejects depth on a non-recursive traversal', () => {
    expect(() => parse('goals ->part_of-> depth(2)')).toThrow(/only valid on a recursive/);
  });

  it('rejects a non-positive depth', () => {
    expect(() => parse('goals ->part_of*-> depth(0)')).toThrow(/positive integer/);
    expect(() => parse('goals ->part_of*-> depth(-1)')).toThrow();
  });
});
