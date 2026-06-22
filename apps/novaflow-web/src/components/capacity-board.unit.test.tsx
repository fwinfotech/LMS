// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { RuntimeProvider } from '../lib/runtime-context';
import { data, routeTransport, runtimeWith } from '../test-runtime';
import { CapacityBoard } from './capacity-board';

const rows = [
  { groupId: 'alice', totalEstimate: 4, itemCount: 2 },
  { groupId: 'bob', totalEstimate: 10, itemCount: 3 },
];

const mount = () => {
  const rt = runtimeWith(
    routeTransport((_m, path) => (path.startsWith('/v1/workload') ? data(200, { rows }) : data(404, null))),
  );
  render(
    <RuntimeProvider runtime={rt}>
      <CapacityBoard />
    </RuntimeProvider>,
  );
};

describe('CapacityBoard', () => {
  it('renders each person with their summed estimate and item count, most-loaded first', async () => {
    mount();
    // bob (10) sorts before alice (4) by default 'total' sort.
    expect(await screen.findByText('bob')).toBeTruthy();
    expect(screen.getByText('10 (3)')).toBeTruthy();
    expect(screen.getByText('4 (2)')).toBeTruthy();
    const order = screen.getAllByText(/alice|bob/).map((el) => el.textContent);
    expect(order).toEqual(['bob', 'alice']);
  });
});
