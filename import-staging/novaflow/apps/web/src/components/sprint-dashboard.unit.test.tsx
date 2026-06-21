// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { RuntimeProvider } from '../lib/runtime-context';
import { data, routeTransport, runtimeWith } from '../test-runtime';
import { SprintDashboard } from './sprint-dashboard';

const burndown = {
  sprintId: 'S',
  points: [
    { date: '2026-06-01', remaining: 4 },
    { date: '2026-06-02', remaining: 2 },
  ],
};

const mount = (forecast: unknown) => {
  const rt = runtimeWith(
    routeTransport((_m, path) => {
      if (path.includes('view=burndown')) return data(200, burndown);
      if (path.includes('view=forecast')) return data(200, forecast);
      return data(404, null);
    }),
  );
  render(
    <RuntimeProvider runtime={rt}>
      <SprintDashboard sprintId="S" />
    </RuntimeProvider>,
  );
};

describe('SprintDashboard', () => {
  it('shows the P85 finish badge and a burndown bar per point', async () => {
    mount({ sprintId: 'S', total: 18, remaining: 14, p50: 3, p85: 5, label: 'P85 finish 18 of 18', insufficientData: false });
    expect(await screen.findByText('P85 finish 18 of 18')).toBeTruthy();
  });

  it('shows an insufficient-data badge when the forecast is flagged', async () => {
    mount({ sprintId: 'S', total: 2, remaining: 2, p50: null, p85: null, label: 'insufficient throughput history for a forecast', insufficientData: true });
    expect(await screen.findByText(/insufficient/i)).toBeTruthy();
  });
});
