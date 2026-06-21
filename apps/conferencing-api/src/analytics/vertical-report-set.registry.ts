/**
 * T017 — vertical report-set registry (feature 018, research R8, FR-007).
 *
 * A pure in-code map: vertical → ordered metricKeys + i18n label keys (the meeting-selection
 * registry precedent). The derived AnalyticsDailyFact model is SHARED across verticals; the
 * vertical only selects WHICH metricKeys + labels + emphasis appear (niche-aware presentation,
 * not separate engines). Switching the vertical changes the set/labels, never the facts/history.
 */

import type { TemplateVertical } from '@repo/conferencing-db';

import type { MetricKey } from './metric-definitions.js';

export interface VerticalReportSet {
  readonly vertical: TemplateVertical;
  /** Ordered metricKeys for this vertical's report set. */
  readonly metrics: readonly MetricKey[];
  /** The vertical's emphasized own-scope metric (the practitioner productivity emphasis, US2). */
  readonly emphasizedOwnMetric: MetricKey;
  /** i18n label key for the report-set title. */
  readonly labelKey: string;
}

/**
 * The R8 map. THERAPY (MVP) → no-show + recurrence; LEGAL → consultation completion; EDUCATION →
 * attendance + certificate issuance; FITNESS → class retention.
 */
export const VERTICAL_REPORT_SETS = {
  THERAPY: {
    vertical: 'THERAPY',
    metrics: ['noShow.rate', 'therapy.recurrence'],
    emphasizedOwnMetric: 'therapy.recurrence',
    labelKey: 'analytics.vertical.therapy',
  },
  LEGAL: {
    vertical: 'LEGAL',
    metrics: ['legal.consultationCompletion'],
    emphasizedOwnMetric: 'legal.consultationCompletion',
    labelKey: 'analytics.vertical.legal',
  },
  EDUCATION: {
    vertical: 'EDUCATION',
    metrics: [
      'attendance.present',
      'attendance.partial',
      'attendance.absent',
      'education.certificateIssuance',
    ],
    emphasizedOwnMetric: 'education.certificateIssuance',
    labelKey: 'analytics.vertical.education',
  },
  FITNESS: {
    vertical: 'FITNESS',
    metrics: ['fitness.retention'],
    emphasizedOwnMetric: 'fitness.retention',
    labelKey: 'analytics.vertical.fitness',
  },
} as const satisfies Record<TemplateVertical, VerticalReportSet>;

/** The MVP default vertical when an org has no resolvable active vertical (R8). */
export const DEFAULT_VERTICAL: TemplateVertical = 'THERAPY';

/** The report set for a vertical (always defined — the map is total over TemplateVertical). */
export function reportSetFor(vertical: TemplateVertical): VerticalReportSet {
  return VERTICAL_REPORT_SETS[vertical];
}
