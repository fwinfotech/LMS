// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { RuntimeProvider } from '../lib/runtime-context';
import { data, routeTransport, runtimeWith } from '../test-runtime';
import { GoalProgress } from './goal-progress';

const mount = (progress: unknown) => {
  const rt = runtimeWith(
    routeTransport((_m, path) =>
      path.includes('/progress') ? data(200, progress) : data(404, null),
    ),
  );
  render(
    <RuntimeProvider runtime={rt}>
      <GoalProgress goalId="G" />
    </RuntimeProvider>,
  );
};

describe('GoalProgress', () => {
  it('renders the derived percent and a done label', async () => {
    mount({ goalId: 'G', fraction: 0.5, completeCount: 2, totalCount: 4, contributingNodeIds: ['a', 'b'] });
    expect(await screen.findByText('50%')).toBeTruthy();
    expect(screen.getByText('2 / 4 done')).toBeTruthy();
    expect(screen.getByText(/2 contributing items/)).toBeTruthy();
  });

  it('shows an empty state for a goal with no tracked work', async () => {
    mount({ goalId: 'G', fraction: 0, completeCount: 0, totalCount: 0, contributingNodeIds: [] });
    expect(await screen.findByText('No tracked work yet')).toBeTruthy();
    expect(screen.getByText('0%')).toBeTruthy();
  });
});
