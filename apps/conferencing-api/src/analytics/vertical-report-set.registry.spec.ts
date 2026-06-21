import { describe, expect, it } from 'vitest';

import {
  DEFAULT_VERTICAL,
  reportSetFor,
  VERTICAL_REPORT_SETS,
} from './vertical-report-set.registry.js';

/**
 * T047 — vertical report-set registry unit spec (US5, SC-003/R8). Each vertical maps to the
 * correct ordered metricKeys + label key; the MVP default is THERAPY.
 */
describe('VERTICAL_REPORT_SETS (R8)', () => {
  it('THERAPY → no-show + recurrence', () => {
    expect(reportSetFor('THERAPY').metrics).toEqual(['noShow.rate', 'therapy.recurrence']);
    expect(reportSetFor('THERAPY').emphasizedOwnMetric).toBe('therapy.recurrence');
  });

  it('LEGAL → consultation completion', () => {
    expect(reportSetFor('LEGAL').metrics).toEqual(['legal.consultationCompletion']);
  });

  it('EDUCATION → attendance + certificate issuance', () => {
    expect(reportSetFor('EDUCATION').metrics).toEqual([
      'attendance.present',
      'attendance.partial',
      'attendance.absent',
      'education.certificateIssuance',
    ]);
  });

  it('FITNESS → class retention', () => {
    expect(reportSetFor('FITNESS').metrics).toEqual(['fitness.retention']);
  });

  it('every vertical has a label key and an emphasized own metric', () => {
    for (const vertical of ['LEGAL', 'THERAPY', 'EDUCATION', 'FITNESS'] as const) {
      const set = VERTICAL_REPORT_SETS[vertical];
      expect(set.labelKey.length).toBeGreaterThan(0);
      expect(set.metrics).toContain(set.emphasizedOwnMetric);
    }
  });

  it('the MVP default vertical is THERAPY', () => {
    expect(DEFAULT_VERTICAL).toBe('THERAPY');
  });
});
