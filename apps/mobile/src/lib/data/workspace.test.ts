import { describe, expect, it } from 'vitest';

import { bucketMyDay, sampleWorkspaceTasks, toViewNodes } from './workspace';

describe('toViewNodes', () => {
  it('maps raw task records to view nodes (title from title|name, due from due|dueAt)', () => {
    const nodes = toViewNodes([
      { id: 'a', title: 'A', due: '2026-01-01' },
      { id: 'b', name: 'B', dueAt: '2026-02-01' },
      { id: 'c', title: 'C' },
    ]);
    expect(nodes).toHaveLength(3);
    expect(nodes[0]).toMatchObject({
      id: 'a',
      type: 'task',
      properties: { title: 'A', due: '2026-01-01' },
    });
    expect(nodes[1]?.properties).toMatchObject({ title: 'B', due: '2026-02-01' });
    expect(nodes[2]?.properties['due']).toBeUndefined();
  });

  it('synthesizes an id when missing and ignores non-records', () => {
    const nodes = toViewNodes([{ title: 'no id' }, 42, null]);
    expect(nodes).toHaveLength(1);
    expect(nodes[0]?.id).toBe('task-0');
  });
});

describe('bucketMyDay', () => {
  it('buckets the sample tasks by due date', () => {
    const now = Date.UTC(2026, 0, 15);
    const sections = bucketMyDay(toViewNodes(sampleWorkspaceTasks(now)), now);
    expect(
      sections.overdue.length +
        sections.today.length +
        sections.upcoming.length +
        sections.noDate.length,
    ).toBe(4);
    expect(sections.noDate.length).toBe(1);
  });
});
