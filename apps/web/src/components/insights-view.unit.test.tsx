// @vitest-environment jsdom
import type { GraphNode } from '@novaflow/api-client';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { RuntimeProvider } from '../lib/runtime-context';
import { testRuntime } from '../test-runtime';
import { InsightsView } from './insights-view';

const NOW = Date.UTC(2026, 5, 18);
const DAY = 86_400_000;

function task(id: string, status: string, agoWeeks = 0): GraphNode {
  const updated = new Date(NOW - agoWeeks * 7 * DAY).toISOString();
  return { id, workspaceId: 'ws-1', type: 'Task', properties: { status }, created: new Date(NOW - (agoWeeks * 7 + 2) * DAY).toISOString(), updated, createdBy: null, deleted: null };
}

const mount = (nodes: GraphNode[]) => {
  render(
    <RuntimeProvider runtime={testRuntime(nodes)}>
      <InsightsView now={NOW} />
    </RuntimeProvider>,
  );
};

describe('InsightsView', () => {
  it('shows a forecast P50/P85 when there is enough completion history', async () => {
    const done = Array.from({ length: 12 }, (_, i) => task(`d${i}`, 'done', i)); // one completion per week, 12 weeks
    mount([...done, task('open1', 'open'), task('open2', 'open')]);
    expect(await screen.findByText('backlog: 2 tasks')).toBeTruthy();
    // forecast panel shows P50 + P85, each labelled "weeks"
    expect(screen.getAllByText('weeks')).toHaveLength(2);
  });

  it('shows a graceful message when there are no completions', async () => {
    mount([task('a', 'open'), task('b', 'in_progress')]);
    expect(await screen.findByText(/Not enough completed-task history/)).toBeTruthy();
    expect(screen.getByText('No completed tasks yet.')).toBeTruthy();
  });
});
