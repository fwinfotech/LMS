/**
 * T032 — the pure completion-rule evaluator (SC-004): min-minutes above/AT(inclusive)/below
 * → PRESENT/PRESENT/PARTIAL; min-percent against effective length; combined rule; zero →
 * ABSENT; same inputs → same verdict (reproducible, server-authoritative; a client cannot
 * assert PRESENT, FR-011); no-rule safe default = "present if any presence".
 */
import { describe, expect, it } from 'vitest';

import { evaluateVerdict } from '../src/attendance/completion-rule.evaluator.js';

const HOUR = 3600;

describe('evaluateVerdict — completion rule (SC-004)', () => {
  it('min-minutes: above / AT (inclusive) → PRESENT, below → PARTIAL', () => {
    expect(evaluateVerdict(31 * 60, HOUR, { minMinutes: 30 })).toBe('PRESENT');
    expect(evaluateVerdict(30 * 60, HOUR, { minMinutes: 30 })).toBe('PRESENT'); // inclusive boundary
    expect(evaluateVerdict(29 * 60, HOUR, { minMinutes: 30 })).toBe('PARTIAL');
  });

  it('min-percent: compared against the effective length', () => {
    // 80% of a 60-min session = 48 min.
    expect(evaluateVerdict(48 * 60, HOUR, { minPercent: 80 })).toBe('PRESENT');
    expect(evaluateVerdict(47 * 60, HOUR, { minPercent: 80 })).toBe('PARTIAL');
  });

  it('combined rule: ALL minima must be met (AND)', () => {
    const rule = { minMinutes: 30, minPercent: 80 };
    expect(evaluateVerdict(48 * 60, HOUR, rule)).toBe('PRESENT'); // 48m ≥ 30m AND ≥ 80%
    expect(evaluateVerdict(40 * 60, HOUR, rule)).toBe('PARTIAL'); // 40m ≥ 30m but < 80% (48m)
    expect(evaluateVerdict(29 * 60, HOUR, rule)).toBe('PARTIAL'); // fails minutes
  });

  it('zero presence → ABSENT regardless of rule', () => {
    expect(evaluateVerdict(0, HOUR, { minMinutes: 30 })).toBe('ABSENT');
    expect(evaluateVerdict(0, HOUR, {})).toBe('ABSENT');
  });

  it('no rule configured → present if any presence (safe default)', () => {
    expect(evaluateVerdict(1, HOUR, {})).toBe('PRESENT');
    expect(evaluateVerdict(0, HOUR, {})).toBe('ABSENT');
  });

  it('percent rule with zero effective length stays deterministic (any presence satisfies)', () => {
    expect(evaluateVerdict(60, 0, { minPercent: 80 })).toBe('PRESENT');
    expect(evaluateVerdict(0, 0, { minPercent: 80 })).toBe('ABSENT');
  });

  it('is reproducible — same inputs always yield the same verdict', () => {
    for (let i = 0; i < 5; i += 1) {
      expect(evaluateVerdict(30 * 60, HOUR, { minMinutes: 30 })).toBe('PRESENT');
    }
  });
});
