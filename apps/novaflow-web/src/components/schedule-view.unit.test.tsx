// @vitest-environment jsdom
import type { ScheduleResult } from '@repo/novaflow-api-client';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { RuntimeProvider } from '../lib/runtime-context';
import { apiErr, data, routeTransport, runtimeWith } from '../test-runtime';
import { ScheduleView } from './schedule-view';

const SCHEDULE: ScheduleResult = {
  duration: 6,
  criticalPath: ['A', 'B', 'C'],
  tasks: [
    { id: 'A', es: 0, ef: 2, ls: 0, lf: 2, slack: 0, slipRisk: 'critical', usedDefaultDuration: false },
    { id: 'B', es: 2, ef: 5, ls: 2, lf: 5, slack: 0, slipRisk: 'critical', usedDefaultDuration: false },
    { id: 'C', es: 5, ef: 6, ls: 5, lf: 6, slack: 0, slipRisk: 'critical', usedDefaultDuration: false },
    { id: 'D', es: 2, ef: 3, ls: 4, lf: 5, slack: 2, slipRisk: 'safe', usedDefaultDuration: false },
  ],
};

const mountWith = (handler: Parameters<typeof routeTransport>[0]) => {
  render(
    <RuntimeProvider runtime={runtimeWith(routeTransport(handler))}>
      <ScheduleView />
    </RuntimeProvider>,
  );
};

const scheduleHandler =
  (result: ScheduleResult) => (method: string, path: string) => {
    if (method === 'GET' && path.startsWith('/v1/schedule')) return data(200, result);
    return apiErr(404, 'NOT_FOUND', 'no route');
  };

describe('ScheduleView', () => {
  it('renders project duration, critical path, and per-task table with critical flag (US1)', async () => {
    mountWith(scheduleHandler(SCHEDULE));
    expect((await screen.findByTestId('project-duration')).textContent).toBe('6');
    expect(screen.getByTestId('critical-path').textContent).toBe('A → B → C');
    expect(screen.getByTestId('critical-A')).toBeTruthy();
    expect(screen.queryByTestId('critical-D')).toBeNull();
  });

  it('renders a zero-state on an empty schedule (FR-013)', async () => {
    mountWith(scheduleHandler({ duration: 0, criticalPath: [], tasks: [] }));
    expect(await screen.findByText(/No tasks to schedule/)).toBeTruthy();
  });

  // T024: slip-risk badges + risky-only filter (US2).
  it('renders slip-risk badges and the risky-only filter hides safe tasks (US2 AS-4)', async () => {
    mountWith(scheduleHandler(SCHEDULE));
    await screen.findByTestId('project-duration');
    expect(screen.getByTestId('row-D')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Show only at-risk and critical'));
    await waitFor(() => expect(screen.queryByTestId('row-D')).toBeNull());
    expect(screen.getByTestId('row-A')).toBeTruthy();
  });

  // T034: what-if modeler renders baseline/new/moved; cycle banner on DEPENDENCY_CYCLE.
  it('the what-if modeler submits and renders baseline / new / moved (US3)', async () => {
    mountWith((method, path) => {
      if (method === 'GET' && path.startsWith('/v1/schedule')) return data(200, SCHEDULE);
      if (method === 'POST' && path === '/v1/schedule/whatif')
        return data(200, { baselineDuration: 6, newDuration: 9, movedMilestone: true });
      return apiErr(404, 'NOT_FOUND', 'no route');
    });
    await screen.findByTestId('project-duration');
    fireEvent.click(screen.getByText('Run what-if'));
    expect((await screen.findByTestId('whatif-moved')).textContent).toBe('Yes');
  });

  it('renders a cycle banner when the schedule returns DEPENDENCY_CYCLE (FR-013, SC-008)', async () => {
    mountWith((method, path) => {
      if (method === 'GET' && path.startsWith('/v1/schedule'))
        return apiErr(422, 'VALIDATION_FAILED', 'cycle', { reason: 'DEPENDENCY_CYCLE' });
      return apiErr(404, 'NOT_FOUND', 'no route');
    });
    expect(await screen.findByText(/contains a cycle/)).toBeTruthy();
  });
});
