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
    expect(q.traversals).toEqual([{ edgeType: 'depends_on', targetType: 'Task' }]);
    expect(q.aggregate).toEqual({ fn: 'count', by: 'status' });
  });

  it('defaults sort direction to asc and parses limit', () => {
    const q = parse('tasks() sort: title limit: 25');
    expect(q.sort).toEqual({ field: 'title', direction: 'asc' });
    expect(q.limit).toBe(25);
  });
});
