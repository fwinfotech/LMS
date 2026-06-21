/**
 * T014 / T052 — the metric-definition catalog (feature 018, research R3, FR-002/FR-004).
 *
 * The single source of truth for every `metricKey` analytics computes. Each descriptor names the
 * SOURCE model the value derives from (so it reconciles by construction, SC-001), whether the
 * metric is `suppressible` (a per-individual-derivable rate/breakdown that carries a cohort, R5),
 * and the metric KIND (a plain count/sum vs. a rate with num/den). The descriptors select ONLY
 * metric/id/timestamp columns from the source — NO content column is ever named (FR-004/SC-006),
 * enforced structurally here and at the data-access layer (the fact model has no content column).
 *
 * The actual aggregation SQL lives in the refresh sweeper (analytics-refresh.sweeper.ts); this
 * catalog is the typed contract every other module (report sets, read service, CSV) keys off.
 */

/** A metric is a plain COUNT/SUM scalar, or a RATE (numerator ÷ denominator). */
export type MetricKind = 'COUNT' | 'RATE';

export interface MetricDefinition {
  /** Stable metric key written to AnalyticsDailyFact.metricKey. */
  readonly key: string;
  /** COUNT (a scalar) or RATE (num/den → a 0..1 rate). */
  readonly kind: MetricKind;
  /**
   * True = a per-individual-derivable aggregate subject to small-cohort suppression (R5). Org
   * totals (meeting/recording counts — the org is the cohort) are false; rates/breakdowns over
   * people (no-show, recurrence, completion, per-active-seat) are true.
   */
  readonly suppressible: boolean;
  /** The source model the value derives from (reconciliation marker, FR-003). */
  readonly source: string;
  /** Human/i18n-stable label key the report set + CSV header use. */
  readonly labelKey: string;
}

/**
 * The metric catalog (R3). Every definition reads an EXISTING column from the named source, so
 * each reconciles with its source by construction. No definition selects a content column.
 */
export const METRIC_DEFINITIONS = {
  // --- Core usage (US1) — org totals, NOT suppressible (cohort = the org). ---
  'meeting.held': {
    key: 'meeting.held',
    kind: 'COUNT',
    suppressible: false,
    source: 'MeetingOccurrence',
    labelKey: 'analytics.metric.meetingHeld',
  },
  'meeting.scheduled': {
    key: 'meeting.scheduled',
    kind: 'COUNT',
    suppressible: false,
    source: 'MeetingOccurrence',
    labelKey: 'analytics.metric.meetingScheduled',
  },
  'meeting.cancelled': {
    key: 'meeting.cancelled',
    kind: 'COUNT',
    suppressible: false,
    source: 'MeetingOccurrence',
    labelKey: 'analytics.metric.meetingCancelled',
  },
  'user.active': {
    key: 'user.active',
    kind: 'COUNT',
    suppressible: false,
    source: 'ParticipantMediaState',
    labelKey: 'analytics.metric.userActive',
  },
  'session.durationSec': {
    key: 'session.durationSec',
    kind: 'COUNT',
    suppressible: false,
    source: 'MediaSession',
    labelKey: 'analytics.metric.sessionDuration',
  },
  'attendance.present': {
    key: 'attendance.present',
    kind: 'COUNT',
    suppressible: false,
    source: 'AttendanceRecord',
    labelKey: 'analytics.metric.attendancePresent',
  },
  'attendance.partial': {
    key: 'attendance.partial',
    kind: 'COUNT',
    suppressible: false,
    source: 'AttendanceRecord',
    labelKey: 'analytics.metric.attendancePartial',
  },
  'attendance.absent': {
    key: 'attendance.absent',
    kind: 'COUNT',
    suppressible: false,
    source: 'AttendanceRecord',
    labelKey: 'analytics.metric.attendanceAbsent',
  },
  'recording.count': {
    key: 'recording.count',
    kind: 'COUNT',
    suppressible: false,
    source: 'Recording',
    labelKey: 'analytics.metric.recordingCount',
  },
  'recording.durationSec': {
    key: 'recording.durationSec',
    kind: 'COUNT',
    suppressible: false,
    source: 'Recording',
    labelKey: 'analytics.metric.recordingDuration',
  },
  'room.occupancy': {
    key: 'room.occupancy',
    kind: 'COUNT',
    suppressible: false,
    source: 'MediaSession',
    labelKey: 'analytics.metric.roomOccupancy',
  },
  // Rates over people — suppressible (a small cohort re-identifies, R5).
  'noShow.rate': {
    key: 'noShow.rate',
    kind: 'RATE',
    suppressible: true,
    source: 'AttendanceRecord',
    labelKey: 'analytics.metric.noShowRate',
  },
  'inviteToJoin.rate': {
    key: 'inviteToJoin.rate',
    kind: 'RATE',
    suppressible: true,
    source: 'LobbyArrival',
    labelKey: 'analytics.metric.inviteToJoinRate',
  },
  // --- Vertical (US5) — all suppressible (rates over caseloads/cohorts). ---
  'legal.consultationCompletion': {
    key: 'legal.consultationCompletion',
    kind: 'RATE',
    suppressible: true,
    source: 'AttendanceRecord',
    labelKey: 'analytics.metric.legalConsultationCompletion',
  },
  'education.certificateIssuance': {
    key: 'education.certificateIssuance',
    kind: 'RATE',
    suppressible: true,
    source: 'Certificate',
    labelKey: 'analytics.metric.educationCertificateIssuance',
  },
  'therapy.recurrence': {
    key: 'therapy.recurrence',
    kind: 'RATE',
    suppressible: true,
    source: 'AttendanceRecord',
    labelKey: 'analytics.metric.therapyRecurrence',
  },
  'fitness.retention': {
    key: 'fitness.retention',
    kind: 'RATE',
    suppressible: true,
    source: 'AttendanceRecord',
    labelKey: 'analytics.metric.fitnessRetention',
  },
  // --- Revenue (US3, billing-gated) — seat counts are org totals; per-seat is suppressible. ---
  'seat.granted': {
    key: 'seat.granted',
    kind: 'COUNT',
    suppressible: false,
    source: 'Subscription',
    labelKey: 'analytics.metric.seatGranted',
  },
  'seat.activeUsed': {
    key: 'seat.activeUsed',
    kind: 'COUNT',
    suppressible: false,
    source: 'ParticipantMediaState',
    labelKey: 'analytics.metric.seatActiveUsed',
  },
  'seat.utilizationRate': {
    key: 'seat.utilizationRate',
    kind: 'RATE',
    suppressible: true,
    source: 'Subscription',
    labelKey: 'analytics.metric.seatUtilizationRate',
  },
  'revenue.perActiveSeat': {
    key: 'revenue.perActiveSeat',
    kind: 'RATE',
    suppressible: true,
    source: 'Invoice',
    labelKey: 'analytics.metric.revenuePerActiveSeat',
  },
  // --- Compliance summary (FR-009) — read-only roll-up of existing signals. ---
  'consent.currentRate': {
    key: 'consent.currentRate',
    kind: 'RATE',
    suppressible: true,
    source: 'ConsentRecord',
    labelKey: 'analytics.metric.consentCurrentRate',
  },
  'attendance.completenessRate': {
    key: 'attendance.completenessRate',
    kind: 'RATE',
    suppressible: true,
    source: 'AttendanceRecord',
    labelKey: 'analytics.metric.attendanceCompletenessRate',
  },
  'certificate.issuanceRate': {
    key: 'certificate.issuanceRate',
    kind: 'RATE',
    suppressible: true,
    source: 'Certificate',
    labelKey: 'analytics.metric.certificateIssuanceRate',
  },
  'audit.coverage': {
    key: 'audit.coverage',
    kind: 'RATE',
    suppressible: false,
    source: 'AuditEvent',
    labelKey: 'analytics.metric.auditCoverage',
  },
  'retention.configuredClasses': {
    key: 'retention.configuredClasses',
    kind: 'COUNT',
    suppressible: false,
    source: 'RetentionPolicy',
    labelKey: 'analytics.metric.retentionConfiguredClasses',
  },
} as const satisfies Record<string, MetricDefinition>;

export type MetricKey = keyof typeof METRIC_DEFINITIONS;

/** All metric keys (a typed list for iteration). */
export const METRIC_KEYS = Object.keys(METRIC_DEFINITIONS) as MetricKey[];

/** The org-wide core usage metric set (US1 / usage.md). */
export const CORE_USAGE_METRICS: readonly MetricKey[] = [
  'meeting.held',
  'meeting.scheduled',
  'meeting.cancelled',
  'user.active',
  'session.durationSec',
  'attendance.present',
  'attendance.partial',
  'attendance.absent',
  'recording.count',
  'recording.durationSec',
  'noShow.rate',
  'inviteToJoin.rate',
  'room.occupancy',
];

/** The practitioner own-scope metric set (US2 / practitioner.md) — vertical metric added per org. */
export const PRACTITIONER_BASE_METRICS: readonly MetricKey[] = [
  'meeting.held',
  'attendance.present',
  'attendance.partial',
  'attendance.absent',
  'noShow.rate',
];

/** The revenue metric set (US3 / revenue.md). */
export const REVENUE_METRICS: readonly MetricKey[] = [
  'revenue.perActiveSeat',
  'seat.granted',
  'seat.activeUsed',
  'seat.utilizationRate',
];

/** The compliance-summary metric set (FR-009 / compliance-summary.md). */
export const COMPLIANCE_METRICS: readonly MetricKey[] = [
  'consent.currentRate',
  'attendance.completenessRate',
  'certificate.issuanceRate',
  'audit.coverage',
  'retention.configuredClasses',
];

/** True if `key` is a known metric key (a content field / unknown key is never a metric). */
export function isMetricKey(key: string): key is MetricKey {
  return Object.prototype.hasOwnProperty.call(METRIC_DEFINITIONS, key);
}

/** The definition for a key (throws on an unknown key — programming error). */
export function metricDefinition(key: MetricKey): MetricDefinition {
  return METRIC_DEFINITIONS[key];
}
