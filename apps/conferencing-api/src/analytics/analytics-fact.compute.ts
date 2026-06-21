import type { PrismaClient } from '@repo/database';

import { isMetricKey, metricDefinition } from './metric-definitions.js';
import { localDayKey } from './org-day.js';

/**
 * T014/T018 — pure-ish metric computation over the source models (feature 018, research R3).
 *
 * For one organization, recompute the per-(metricKey, day, dimension, scope) facts from the
 * EXISTING source models (013 attendance/certificates, 004 media, 002 occurrences, 003 lobby,
 * 008 recordings, 012 consent, 014 retention, 015 billing). Reads via the global PRISMA client
 * (cross-table, like the sweepers); selects ONLY metric/id/timestamp columns — NO content column
 * (FR-004/SC-006). Each value reconciles with its source by construction (SC-001).
 *
 * Facts are emitted both org-wide (`scopeKey="org"`) and per-host (`scopeKey="host:<id>"`) so
 * own-scope reads hit pre-computed rows (R4). Day bucketing is by the org timezone (R7).
 */

/** One computed fact row (the writer upserts these on the idempotency key). */
export interface ComputedFact {
  metricKey: string;
  bucketDate: string; // org-tz day-key (YYYY-MM-DD)
  dimensionKey: string;
  scopeKey: string; // "org" | "host:<accountId>"
  numerator: number | null;
  denominator: number | null;
  valueNumeric: number | null;
  cohortSize: number;
  suppressible: boolean;
}

/** An accumulator bucket keyed by metric+day+dimension+scope. */
interface Acc {
  numerator: number;
  denominator: number;
  value: number;
  cohort: Set<string>;
}

const ORG = 'org';
const ALL = '_all';

function hostScope(hostAccountId: string | null): string {
  return hostAccountId === null ? ORG : `host:${hostAccountId}`;
}

/**
 * The computation engine. One instance per refresh; `compute(orgId, tz)` returns every fact row
 * for the org over its full history (bounded recompute — modest specialist-SaaS volumes, R2).
 */
export class AnalyticsFactCompute {
  constructor(private readonly prisma: PrismaClient) {}

  async compute(organizationId: string, timezone: string): Promise<ComputedFact[]> {
    // counters keyed `metricKey|day|dimension|scope`
    const counts = new Map<string, Acc>();

    const bump = (
      metricKey: string,
      day: string,
      dimension: string,
      scope: string,
      delta: { numerator?: number; denominator?: number; value?: number; subject?: string },
    ): void => {
      const key = `${metricKey}|${day}|${dimension}|${scope}`;
      let acc = counts.get(key);
      if (acc === undefined) {
        acc = { numerator: 0, denominator: 0, value: 0, cohort: new Set() };
        counts.set(key, acc);
      }
      if (delta.numerator !== undefined) acc.numerator += delta.numerator;
      if (delta.denominator !== undefined) acc.denominator += delta.denominator;
      if (delta.value !== undefined) acc.value += delta.value;
      if (delta.subject !== undefined) acc.cohort.add(delta.subject);
    };

    // Meeting host map (occurrence/session → hostAccountId), so per-host scoping is available.
    const meetings = await this.prisma.meeting.findMany({
      where: { organizationId },
      select: { id: true, hostAccountId: true },
    });
    const meetingHost = new Map<string, string>(meetings.map((m) => [m.id, m.hostAccountId]));

    // --- meeting.held / scheduled / cancelled (MeetingOccurrence by status) -----------------
    const occurrences = await this.prisma.meetingOccurrence.findMany({
      where: { organizationId },
      select: {
        id: true,
        meetingId: true,
        status: true,
        startsAt: true,
        endedAt: true,
        cancelledAt: true,
      },
    });
    for (const occ of occurrences) {
      const host = meetingHost.get(occ.meetingId) ?? null;
      const scopes = host === null ? [ORG] : [ORG, hostScope(host)];
      const heldDay = occ.endedAt !== null ? localDayKey(occ.endedAt, timezone) : null;
      const schedDay = localDayKey(occ.startsAt, timezone);
      const cancelDay = occ.cancelledAt !== null ? localDayKey(occ.cancelledAt, timezone) : null;
      for (const scope of scopes) {
        if (occ.status === 'ENDED' || heldDay !== null) {
          bump('meeting.held', heldDay ?? schedDay, ALL, scope, { value: 1 });
        }
        if (occ.status === 'CANCELLED' || cancelDay !== null) {
          bump('meeting.cancelled', cancelDay ?? schedDay, ALL, scope, { value: 1 });
        }
        bump('meeting.scheduled', schedDay, ALL, scope, { value: 1 });
      }
    }

    // --- session.durationSec + room.occupancy (MediaSession) --------------------------------
    const sessions = await this.prisma.mediaSession.findMany({
      where: { organizationId },
      select: {
        id: true,
        meetingId: true,
        roomName: true,
        startedAt: true,
        endedAt: true,
      },
    });
    for (const s of sessions) {
      if (s.endedAt === null) continue; // only completed sessions contribute duration
      const host = meetingHost.get(s.meetingId) ?? null;
      const day = localDayKey(s.endedAt, timezone);
      const durSec = Math.max(0, Math.round((s.endedAt.getTime() - s.startedAt.getTime()) / 1000));
      const scopes = host === null ? [ORG] : [ORG, hostScope(host)];
      for (const scope of scopes) {
        bump('session.durationSec', day, ALL, scope, { value: durSec });
        // room.occupancy: per-room session count (dimension = roomName), org-scope only.
        if (scope === ORG) {
          bump('room.occupancy', day, s.roomName, ORG, { value: 1 });
        }
      }
    }

    // --- user.active + seat.activeUsed (distinct identities w/ a media presence) -------------
    const presences = await this.prisma.participantMediaState.findMany({
      where: { organizationId },
      select: {
        resolvedIdentityKey: true,
        mediaSessionId: true,
        joinedAt: true,
      },
    });
    const sessionMeeting = new Map<string, string>(sessions.map((s) => [s.id, s.meetingId]));
    for (const p of presences) {
      const meetingId = sessionMeeting.get(p.mediaSessionId);
      const host = meetingId !== undefined ? (meetingHost.get(meetingId) ?? null) : null;
      const day = localDayKey(p.joinedAt, timezone);
      const scopes = host === null ? [ORG] : [ORG, hostScope(host)];
      for (const scope of scopes) {
        bump('user.active', day, ALL, scope, { subject: p.resolvedIdentityKey });
        if (scope === ORG) {
          bump('seat.activeUsed', day, ALL, ORG, { subject: p.resolvedIdentityKey });
        }
      }
    }

    // --- attendance.* + noShow.rate + completeness + vertical recurrence/retention/completion -
    const attendance = await this.prisma.vmAttendanceRecord.findMany({
      where: { organizationId },
      select: {
        meetingId: true,
        resolvedIdentityKey: true,
        derivedVerdict: true,
        overrideVerdict: true,
        firstJoinAt: true,
        createdAt: true,
      },
    });
    // recurrence/retention: count distinct subjects with >=2 attended sessions per host+day.
    const attendedBySubjectScope = new Map<string, Map<string, number>>(); // scope|day -> subject -> count
    for (const a of attendance) {
      const host = meetingHost.get(a.meetingId) ?? null;
      const effective = a.overrideVerdict ?? a.derivedVerdict;
      const day = localDayKey(a.firstJoinAt ?? a.createdAt, timezone);
      const scopes = host === null ? [ORG] : [ORG, hostScope(host)];
      for (const scope of scopes) {
        if (effective === 'PRESENT') bump('attendance.present', day, ALL, scope, { value: 1 });
        else if (effective === 'PARTIAL') bump('attendance.partial', day, ALL, scope, { value: 1 });
        else bump('attendance.absent', day, ALL, scope, { value: 1 });

        // no-show rate: absent ÷ all invited (every record is an invited identity).
        bump('noShow.rate', day, ALL, scope, {
          numerator: effective === 'ABSENT' ? 1 : 0,
          denominator: 1,
          subject: a.resolvedIdentityKey,
        });
        // attendance.completenessRate (compliance): present+partial ÷ all.
        bump('attendance.completenessRate', day, ALL, scope, {
          numerator: effective === 'ABSENT' ? 0 : 1,
          denominator: 1,
          subject: a.resolvedIdentityKey,
        });
        // legal consultation completion: present (completed) ÷ scheduled (all records).
        bump('legal.consultationCompletion', day, ALL, scope, {
          numerator: effective === 'PRESENT' ? 1 : 0,
          denominator: 1,
          subject: a.resolvedIdentityKey,
        });

        // recurrence/retention prep: only count attended (present/partial) sessions per subject.
        if (effective !== 'ABSENT') {
          const skey = `${scope}|${day}`;
          let m = attendedBySubjectScope.get(skey);
          if (m === undefined) {
            m = new Map();
            attendedBySubjectScope.set(skey, m);
          }
          m.set(a.resolvedIdentityKey, (m.get(a.resolvedIdentityKey) ?? 0) + 1);
        }
      }
    }
    // recurrence/retention: subjects with >=2 attended ÷ subjects with >=1.
    for (const [skey, subjects] of attendedBySubjectScope) {
      const [scope, day] = skey.split('|') as [string, string];
      let returners = 0;
      for (const count of subjects.values()) if (count >= 2) returners += 1;
      const total = subjects.size;
      for (const metric of ['therapy.recurrence', 'fitness.retention'] as const) {
        const key = `${metric}|${day}|${ALL}|${scope}`;
        const acc: Acc = { numerator: returners, denominator: total, value: 0, cohort: new Set() };
        for (const subject of subjects.keys()) acc.cohort.add(subject);
        counts.set(key, acc);
      }
    }

    // --- inviteToJoin.rate (LobbyArrival admitted ÷ all arrivals) ----------------------------
    const arrivals = await this.prisma.lobbyArrival.findMany({
      where: { organizationId },
      select: {
        meetingId: true,
        resolvedIdentityKey: true,
        state: true,
        admittedAt: true,
        arrivedAt: true,
      },
    });
    for (const arr of arrivals) {
      const host = meetingHost.get(arr.meetingId) ?? null;
      const day = localDayKey(arr.arrivedAt, timezone);
      const scopes = host === null ? [ORG] : [ORG, hostScope(host)];
      const admitted = arr.admittedAt !== null ? 1 : 0;
      for (const scope of scopes) {
        bump('inviteToJoin.rate', day, ALL, scope, {
          numerator: admitted,
          denominator: 1,
          subject: arr.resolvedIdentityKey,
        });
      }
    }

    // --- recording.count / recording.durationSec (Recording FINALIZED) ----------------------
    const recordings = await this.prisma.vmRecording.findMany({
      where: { organizationId, status: 'FINALIZED' },
      select: { meetingId: true, durationMs: true, stoppedAt: true, startedAt: true },
    });
    for (const r of recordings) {
      const host = meetingHost.get(r.meetingId) ?? null;
      const day = localDayKey(r.stoppedAt ?? r.startedAt, timezone);
      const durSec = r.durationMs !== null ? Math.round(r.durationMs / 1000) : 0;
      const scopes = host === null ? [ORG] : [ORG, hostScope(host)];
      for (const scope of scopes) {
        bump('recording.count', day, ALL, scope, { value: 1 });
        bump('recording.durationSec', day, ALL, scope, { value: durSec });
      }
    }

    // --- education.certificateIssuance + certificate.issuanceRate (Certificate ISSUED) ------
    const certificates = await this.prisma.vmCertificate.findMany({
      where: { organizationId },
      select: { meetingId: true, subjectKey: true, status: true, issuedAt: true },
    });
    for (const c of certificates) {
      const host = meetingHost.get(c.meetingId) ?? null;
      const day = localDayKey(c.issuedAt, timezone);
      const issued = c.status === 'ISSUED' ? 1 : 0;
      const scopes = host === null ? [ORG] : [ORG, hostScope(host)];
      for (const scope of scopes) {
        for (const metric of [
          'education.certificateIssuance',
          'certificate.issuanceRate',
        ] as const) {
          bump(metric, day, ALL, scope, {
            numerator: issued,
            denominator: 1,
            subject: c.subjectKey,
          });
        }
      }
    }

    // --- consent.currentRate (ConsentRecord ACCEPT ÷ all decisions) -------------------------
    const consents = await this.prisma.vmConsentRecord.findMany({
      where: { organizationId },
      select: { subjectKey: true, decision: true, createdAt: true },
    });
    for (const c of consents) {
      const day = localDayKey(c.createdAt, timezone);
      bump('consent.currentRate', day, ALL, ORG, {
        numerator: c.decision === 'ACCEPT' ? 1 : 0,
        denominator: 1,
        subject: c.subjectKey,
      });
    }

    // --- audit.coverage (sessions with an audit timeline ÷ ended sessions) ------------------
    const auditTargets = await this.prisma.auditEvent.findMany({
      where: { organizationId, targetType: 'MediaSession' },
      select: { targetId: true },
    });
    const sessionsWithAudit = new Set(
      auditTargets.map((e) => e.targetId).filter((id): id is string => id !== null),
    );
    for (const s of sessions) {
      if (s.endedAt === null) continue;
      const day = localDayKey(s.endedAt, timezone);
      bump('audit.coverage', day, ALL, ORG, {
        numerator: sessionsWithAudit.has(s.id) ? 1 : 0,
        denominator: 1,
      });
    }

    // --- retention.configuredClasses (count of data classes with an org retention value) ----
    // A current-posture count attributed to "today" (the latest configured value); read-only.
    const retentionPolicies = await this.prisma.retentionPolicy.findMany({
      where: { organizationId },
      select: { updatedAt: true },
    });
    if (retentionPolicies.length > 0) {
      const latest = retentionPolicies.reduce(
        (max, r) => (r.updatedAt > max ? r.updatedAt : max),
        retentionPolicies[0]!.updatedAt,
      );
      const day = localDayKey(latest, timezone);
      bump('retention.configuredClasses', day, ALL, ORG, { value: retentionPolicies.length });
    }

    // --- billing facts (revenue.perActiveSeat / seat.granted / seat.utilizationRate) --------
    await this.computeBilling(organizationId, timezone, bump);

    // Materialise the accumulators into fact rows.
    return this.materialize(counts);
  }

  private async computeBilling(
    organizationId: string,
    timezone: string,
    bump: (
      metricKey: string,
      day: string,
      dimension: string,
      scope: string,
      delta: { numerator?: number; denominator?: number; value?: number; subject?: string },
    ) => void,
  ): Promise<void> {
    const subscription = await this.prisma.subscription.findUnique({
      where: { organizationId },
      select: { id: true, seats: true },
    });
    if (subscription === null) return;

    const grants = await this.prisma.vmSeatGrant.findMany({
      where: { organizationId, status: 'ACTIVE' },
      select: { seats: true },
    });
    const grantedSeats = subscription.seats + grants.reduce((sum, g) => sum + g.seats, 0);

    const invoices = await this.prisma.invoice.findMany({
      where: { organizationId },
      select: { totalMinor: true, issuedAt: true },
    });
    // seat.granted: a per-day snapshot keyed on invoice issuance days (the revenue periods).
    // revenue.perActiveSeat: invoice total / active seats that day (computed in materialize from
    // the seat.activeUsed cohort). We stage the numerator (invoice total) and the granted seats.
    for (const inv of invoices) {
      const day = localDayKey(inv.issuedAt, timezone);
      bump('revenue.perActiveSeat', day, ALL, ORG, { numerator: inv.totalMinor });
      bump('seat.granted', day, ALL, ORG, { value: grantedSeats });
    }
    // seat.utilizationRate + revenue.perActiveSeat denominators are filled in materialize() using
    // the seat.activeUsed cohort for the same day (active ÷ granted; revenue ÷ active).
  }

  /** Resolve accumulators into ComputedFact rows (kind-aware: COUNT vs RATE). */
  private materialize(counts: Map<string, Acc>): ComputedFact[] {
    // Index active-used cohort sizes per day for the billing rates.
    const activeUsedByDay = new Map<string, number>();
    const grantedByDay = new Map<string, number>();
    for (const [key, acc] of counts) {
      const [metricKey, day, , scope] = key.split('|') as [string, string, string, string];
      if (scope !== ORG) continue;
      if (metricKey === 'seat.activeUsed') activeUsedByDay.set(day, acc.cohort.size);
      if (metricKey === 'seat.granted') grantedByDay.set(day, acc.value);
    }

    const out: ComputedFact[] = [];
    for (const [key, acc] of counts) {
      const [metricKey, bucketDate, dimensionKey, scopeKey] = key.split('|') as [
        string,
        string,
        string,
        string,
      ];
      const def = isMetricKey(metricKey) ? metricDefinition(metricKey) : null;
      if (def === null) continue;

      let numerator: number | null = null;
      let denominator: number | null = null;
      let valueNumeric: number | null = null;
      const cohortSize = acc.cohort.size;

      if (metricKey === 'user.active' || metricKey === 'seat.activeUsed') {
        // distinct-identity counts — the value is the cohort size, not a summed value.
        valueNumeric = acc.cohort.size;
      } else if (metricKey === 'seat.utilizationRate') {
        // synthesised below; skip the accumulator copy
        continue;
      } else if (metricKey === 'revenue.perActiveSeat') {
        const active = activeUsedByDay.get(bucketDate) ?? 0;
        numerator = acc.numerator;
        denominator = active;
        valueNumeric = active > 0 ? acc.numerator / active : null;
      } else if (def.kind === 'RATE') {
        numerator = acc.numerator;
        denominator = acc.denominator;
        valueNumeric = acc.denominator > 0 ? acc.numerator / acc.denominator : null;
      } else {
        valueNumeric = acc.value;
      }

      out.push({
        metricKey,
        bucketDate,
        dimensionKey,
        scopeKey,
        numerator,
        denominator,
        valueNumeric,
        cohortSize,
        suppressible: def.suppressible,
      });
    }

    // Synthesize seat.utilizationRate per day (active ÷ granted) — org scope.
    for (const [day, granted] of grantedByDay) {
      const active = activeUsedByDay.get(day) ?? 0;
      out.push({
        metricKey: 'seat.utilizationRate',
        bucketDate: day,
        dimensionKey: ALL,
        scopeKey: ORG,
        numerator: active,
        denominator: granted,
        valueNumeric: granted > 0 ? active / granted : null,
        cohortSize: active,
        suppressible: true,
      });
    }

    return out;
  }
}
