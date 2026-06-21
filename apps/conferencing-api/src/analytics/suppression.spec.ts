import { describe, expect, it } from 'vitest';

import { applySuppression, type ResidualChild, suppressResiduals } from './suppression.js';

/**
 * T043 — suppression-engine unit spec (US6, SC-007). Below/at/above-k boundary (inclusive at k),
 * default-deny on unknown cohort, non-suppressible always shown, and the anti-differencing
 * residual rule (US6-AS5).
 */
describe('applySuppression (small-cohort, k boundary)', () => {
  const k = 5;

  it('suppresses a suppressible value whose cohort is below k', () => {
    const r = applySuppression({ value: 0.5, suppressible: true, cohortSize: 4 }, k);
    expect(r.suppressed).toBe(true);
    // the value is never present on a suppressed result
    expect('value' in r).toBe(false);
  });

  it('shows a suppressible value at the inclusive boundary (cohort === k)', () => {
    const r = applySuppression({ value: 0.5, suppressible: true, cohortSize: 5 }, k);
    expect(r.suppressed).toBe(false);
    expect(r.suppressed === false && r.value).toBe(0.5);
  });

  it('shows a suppressible value above k', () => {
    const r = applySuppression({ value: 0.42, suppressible: true, cohortSize: 22 }, k);
    expect(r).toEqual({ suppressed: false, value: 0.42 });
  });

  it('default-denies an unknown/ambiguous cohort on a suppressible metric', () => {
    expect(applySuppression({ value: 1, suppressible: true, cohortSize: null }, k).suppressed).toBe(
      true,
    );
    expect(
      applySuppression({ value: 1, suppressible: true, cohortSize: undefined }, k).suppressed,
    ).toBe(true);
  });

  it('never suppresses a non-suppressible metric (org totals)', () => {
    const r = applySuppression({ value: 312, suppressible: false, cohortSize: 0 }, k);
    expect(r).toEqual({ suppressed: false, value: 312 });
  });
});

describe('suppressResiduals (anti-differencing, US6-AS5)', () => {
  it('suppresses the largest shown child when exactly one child is suppressed under a shown parent', () => {
    const children: ResidualChild[] = [
      { dimensionKey: 'a', result: { suppressed: false, value: 10 } },
      { dimensionKey: 'b', result: { suppressed: false, value: 3 } },
      { dimensionKey: 'c', result: { suppressed: true } },
    ];
    const out = suppressResiduals(true, children);
    // 'c' stays suppressed; the largest shown ('a') is now also suppressed so total − shown ≠ c.
    expect(out.find((x) => x.dimensionKey === 'c')?.result.suppressed).toBe(true);
    expect(out.find((x) => x.dimensionKey === 'a')?.result.suppressed).toBe(true);
    expect(out.find((x) => x.dimensionKey === 'b')?.result.suppressed).toBe(false);
  });

  it('does nothing when the parent total is hidden (a hidden parent leaks nothing)', () => {
    const children: ResidualChild[] = [
      { dimensionKey: 'a', result: { suppressed: false, value: 10 } },
      { dimensionKey: 'b', result: { suppressed: true } },
    ];
    const out = suppressResiduals(false, children);
    expect(out.find((x) => x.dimensionKey === 'a')?.result.suppressed).toBe(false);
  });

  it('does nothing when zero or multiple children are suppressed', () => {
    const none: ResidualChild[] = [
      { dimensionKey: 'a', result: { suppressed: false, value: 10 } },
      { dimensionKey: 'b', result: { suppressed: false, value: 3 } },
    ];
    expect(suppressResiduals(true, none).every((x) => !x.result.suppressed)).toBe(true);

    const two: ResidualChild[] = [
      { dimensionKey: 'a', result: { suppressed: false, value: 10 } },
      { dimensionKey: 'b', result: { suppressed: true } },
      { dimensionKey: 'c', result: { suppressed: true } },
    ];
    expect(suppressResiduals(true, two).filter((x) => x.result.suppressed).length).toBe(2);
  });
});
