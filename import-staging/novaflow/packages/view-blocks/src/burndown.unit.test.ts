import { describe, expect, it } from 'vitest';

import { buildBurndown } from './burndown';

describe('buildBurndown', () => {
  const burndown = {
    sprintId: 'S',
    points: [
      { date: '2026-06-01', remaining: 4 },
      { date: '2026-06-02', remaining: 3 },
      { date: '2026-06-03', remaining: 1 },
    ],
  };

  it('overlays an ideal straight-line reference from start to 0', () => {
    const v = buildBurndown(burndown);
    expect(v.points.map((p) => p.ideal)).toEqual([4, 2, 0]);
    expect(v.points.map((p) => p.remaining)).toEqual([4, 3, 1]);
  });

  it('renders the forecast badge from the label', () => {
    const v = buildBurndown(burndown, {
      sprintId: 'S',
      total: 18,
      remaining: 14,
      p50: 3,
      p85: 5,
      label: 'P85 finish 18 of 18',
      insufficientData: false,
    });
    expect(v.forecastBadge).toBe('P85 finish 18 of 18');
    expect(v.insufficientData).toBe(false);
  });

  it('shows an insufficient-data badge when the forecast is flagged', () => {
    const v = buildBurndown(burndown, {
      sprintId: 'S',
      total: 2,
      remaining: 2,
      p50: null,
      p85: null,
      label: 'insufficient throughput history for a forecast',
      insufficientData: true,
    });
    expect(v.forecastBadge).toMatch(/insufficient/i);
    expect(v.insufficientData).toBe(true);
  });

  it('handles an empty / single-point series without dividing by zero', () => {
    expect(buildBurndown({ sprintId: 'S', points: [] }).points).toEqual([]);
    const single = buildBurndown({ sprintId: 'S', points: [{ date: '2026-06-01', remaining: 5 }] });
    expect(single.points[0]!.ideal).toBe(0);
  });
});
