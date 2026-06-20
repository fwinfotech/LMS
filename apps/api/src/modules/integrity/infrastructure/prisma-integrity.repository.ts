import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';

import type {
  AnomalyKind,
  CorpusMode,
  HoldState,
  OriginalityRollupState,
  ProviderStance,
  ResultState,
  RiskLevel,
} from '../domain/integrity';
import { isCorpusMode, isProviderStance } from '../domain/integrity';
import type {
  AnomalyFlagData,
  DeriveReportArgs,
  IntegrityPolicyData,
  IntegrityReportData,
  IntegrityRepository,
  MonitoringRecordData,
  OriginalityResultData,
  StartMonitoringArgs,
  UpsertPolicyArgs,
} from '../domain/ports';

const db = () => getClient('primary');

const isUniqueViolation = (e: unknown): boolean =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

/**
 * 045 persistence (Art. IV/XII). All reads/writes are tenant-scoped. Re-derivation is idempotent off the
 * `@@unique(tenantId, submissionId)` + `@@unique(tenantId, submissionId, answerRef)` keys (FR-011) — a
 * concurrent first-derive loser swallows P2002 and reloads. The outbox events (`IntegrityReportRaised`,
 * `IntegrityHoldCleared`) are appended in the SAME transaction as the report write (Art. VII/XIV).
 */
@Injectable()
export class PrismaIntegrityRepository implements IntegrityRepository {
  async upsertPolicy(args: UpsertPolicyArgs): Promise<IntegrityPolicyData> {
    const row = await db().integrityPolicy.upsert({
      where: {
        tenantId_assessmentId: { tenantId: args.tenantId, assessmentId: args.assessmentId },
      },
      create: {
        id: args.id,
        tenantId: args.tenantId,
        assessmentId: args.assessmentId,
        monitoringRequired: args.monitoringRequired,
        originalityEnabled: args.originalityEnabled,
        corpus: args.corpus,
        flagSimilarityPct: args.flagSimilarityPct,
        holdFlagged: args.holdFlagged,
        providerUnavailableStance: args.providerUnavailableStance,
        createdAt: args.now,
        updatedAt: args.now,
      },
      update: {
        monitoringRequired: args.monitoringRequired,
        originalityEnabled: args.originalityEnabled,
        corpus: args.corpus,
        flagSimilarityPct: args.flagSimilarityPct,
        holdFlagged: args.holdFlagged,
        providerUnavailableStance: args.providerUnavailableStance,
        updatedAt: args.now,
        deletedAt: null,
      },
    });
    return toPolicy(row);
  }

  async findPolicy(tenantId: string, assessmentId: string): Promise<IntegrityPolicyData | null> {
    const row = await db().integrityPolicy.findFirst({
      where: { tenantId, assessmentId, deletedAt: null },
    });
    return row ? toPolicy(row) : null;
  }

  async findMonitoringByLearner(
    tenantId: string,
    assessmentId: string,
    learnerId: string,
  ): Promise<MonitoringRecordData | null> {
    const row = await db().attemptMonitoringRecord.findFirst({
      where: { tenantId, assessmentId, learnerId },
      orderBy: { startedAt: 'desc' },
    });
    return row ? toMonitoring(row) : null;
  }

  async startMonitoring(args: StartMonitoringArgs): Promise<MonitoringRecordData> {
    const row = await db().attemptMonitoringRecord.create({
      data: {
        id: args.id,
        tenantId: args.tenantId,
        assessmentId: args.assessmentId,
        submissionId: args.submissionId,
        learnerId: args.learnerId,
        providerSessionRef: args.providerSessionRef,
        consentRecorded: true,
        status: 'started',
        startedAt: args.now,
      },
    });
    return toMonitoring(row);
  }

  async findReport(tenantId: string, submissionId: string): Promise<IntegrityReportData | null> {
    const report = await db().integrityReport.findFirst({
      where: { tenantId, submissionId },
      include: { results: true, flags: true },
    });
    return report ? toReport(report) : null;
  }

  async deriveReport(args: DeriveReportArgs): Promise<IntegrityReportData> {
    try {
      return await db().$transaction(async (tx) => {
        const existing = await tx.integrityReport.findFirst({
          where: { tenantId: args.tenantId, submissionId: args.submissionId },
        });
        const reportId = existing?.id ?? args.reportId;
        const wasHeld = existing?.holdState === 'held' || existing?.holdState === 'acknowledged';
        const holdState: HoldState =
          existing?.holdState === 'acknowledged'
            ? 'acknowledged'
            : args.hold
              ? 'held'
              : existing?.holdState === 'held'
                ? 'held'
                : 'none';

        if (existing) {
          await tx.integrityReport.update({
            where: { id: reportId },
            data: {
              riskLevel: args.riskLevel,
              originalityState: args.originalityState,
              holdState,
              updatedAt: args.now,
            },
          });
        } else {
          await tx.integrityReport.create({
            data: {
              id: reportId,
              tenantId: args.tenantId,
              submissionId: args.submissionId,
              assessmentId: args.assessmentId,
              riskLevel: args.riskLevel,
              originalityState: args.originalityState,
              holdState,
              createdAt: args.now,
              updatedAt: args.now,
            },
          });
        }

        // Idempotent per-answer upsert (one result per answerRef).
        for (const r of args.results) {
          await tx.originalityResult.upsert({
            where: {
              tenantId_submissionId_answerRef: {
                tenantId: args.tenantId,
                submissionId: args.submissionId,
                answerRef: r.answerRef,
              },
            },
            create: {
              id: args.resultIdFor(r.answerRef),
              tenantId: args.tenantId,
              reportId,
              submissionId: args.submissionId,
              answerRef: r.answerRef,
              similarityPct: r.similarityPct,
              matchedSources: r.matchedSources as Prisma.InputJsonValue,
              state: r.state,
              checkedAt: r.state === 'pending' ? null : args.now,
            },
            update: {
              reportId,
              similarityPct: r.similarityPct,
              matchedSources: r.matchedSources as Prisma.InputJsonValue,
              state: r.state,
              checkedAt: r.state === 'pending' ? null : args.now,
            },
          });
        }

        // Flags are derived state: replace them wholesale on each derivation.
        await tx.anomalyFlag.deleteMany({ where: { tenantId: args.tenantId, reportId } });
        for (const f of args.flags) {
          await tx.anomalyFlag.create({
            data: {
              id: args.flagId(),
              tenantId: args.tenantId,
              reportId,
              submissionId: args.submissionId,
              kind: f.kind,
              detail: f.detail,
              observedAt: args.now,
            },
          });
        }

        // Emit IntegrityReportRaised exactly when the report FIRST becomes held (Art. XIV single owner).
        if (holdState === 'held' && !wasHeld) {
          await appendToOutbox(
            tx,
            {
              name: 'IntegrityReportRaised',
              occurredAt: args.now,
              tenantId: args.tenantId,
              payload: {
                submissionId: args.submissionId,
                assessmentId: args.assessmentId,
                riskLevel: args.riskLevel,
              },
            },
            {
              aggregateType: 'IntegrityReport',
              aggregateId: reportId,
              tenantId: args.tenantId,
            },
          );
        }

        const reloaded = await tx.integrityReport.findFirstOrThrow({
          where: { id: reportId },
          include: { results: true, flags: true },
        });
        return toReport(reloaded);
      });
    } catch (e) {
      if (isUniqueViolation(e)) {
        // A concurrent first-derive won — reload the winner's report (FR-011 idempotency).
        const reloaded = await this.findReport(args.tenantId, args.submissionId);
        if (reloaded) return reloaded;
      }
      throw e;
    }
  }

  async acknowledge(
    tenantId: string,
    submissionId: string,
    actorId: string,
    now: Date,
  ): Promise<IntegrityReportData> {
    return this.clearHold(tenantId, submissionId, actorId, now);
  }

  async overrideHold(
    tenantId: string,
    submissionId: string,
    actorId: string,
    now: Date,
  ): Promise<IntegrityReportData> {
    return this.clearHold(tenantId, submissionId, actorId, now);
  }

  private async clearHold(
    tenantId: string,
    submissionId: string,
    actorId: string,
    now: Date,
  ): Promise<IntegrityReportData> {
    return db().$transaction(async (tx) => {
      const report = await tx.integrityReport.findFirstOrThrow({
        where: { tenantId, submissionId },
      });
      await tx.integrityReport.update({
        where: { id: report.id },
        data: {
          holdState: 'acknowledged',
          acknowledgedBy: actorId,
          acknowledgedAt: now,
          updatedAt: now,
        },
      });
      await appendToOutbox(
        tx,
        {
          name: 'IntegrityHoldCleared',
          occurredAt: now,
          tenantId,
          payload: { submissionId, acknowledgedBy: actorId },
        },
        { aggregateType: 'IntegrityReport', aggregateId: report.id, tenantId },
      );
      const reloaded = await tx.integrityReport.findFirstOrThrow({
        where: { id: report.id },
        include: { results: true, flags: true },
      });
      return toReport(reloaded);
    });
  }
}

// ── row mappers ─────────────────────────────────────────────────────────────────

interface PolicyRow {
  assessmentId: string;
  tenantId: string;
  id: string;
  monitoringRequired: boolean;
  originalityEnabled: boolean;
  corpus: string;
  flagSimilarityPct: number;
  holdFlagged: boolean;
  providerUnavailableStance: string;
}

const toPolicy = (r: PolicyRow): IntegrityPolicyData => ({
  id: r.id,
  tenantId: r.tenantId,
  assessmentId: r.assessmentId,
  monitoringRequired: r.monitoringRequired,
  originalityEnabled: r.originalityEnabled,
  corpus: (isCorpusMode(r.corpus) ? r.corpus : 'external_only') as CorpusMode,
  flagSimilarityPct: r.flagSimilarityPct,
  holdFlagged: r.holdFlagged,
  providerUnavailableStance: (isProviderStance(r.providerUnavailableStance)
    ? r.providerUnavailableStance
    : 'fail_closed') as ProviderStance,
});

interface MonitoringRow {
  id: string;
  tenantId: string;
  assessmentId: string;
  submissionId: string | null;
  learnerId: string;
  providerSessionRef: string | null;
  consentRecorded: boolean;
  status: string;
}

const toMonitoring = (r: MonitoringRow): MonitoringRecordData => ({
  id: r.id,
  tenantId: r.tenantId,
  assessmentId: r.assessmentId,
  submissionId: r.submissionId,
  learnerId: r.learnerId,
  providerSessionRef: r.providerSessionRef,
  consentRecorded: r.consentRecorded,
  status: (r.status === 'completed' || r.status === 'incomplete' ? r.status : 'started') as
    | 'started'
    | 'completed'
    | 'incomplete',
});

interface ResultRow {
  answerRef: string;
  similarityPct: number | null;
  matchedSources: Prisma.JsonValue;
  state: string;
  checkedAt: Date | null;
}
interface FlagRow {
  kind: string;
  detail: string | null;
  observedAt: Date;
}
interface ReportRow {
  id: string;
  tenantId: string;
  submissionId: string;
  assessmentId: string;
  riskLevel: string;
  holdState: string;
  originalityState: string;
  acknowledgedBy: string | null;
  results: ResultRow[];
  flags: FlagRow[];
}

const toResult = (r: ResultRow): OriginalityResultData => ({
  answerRef: r.answerRef,
  similarityPct: r.similarityPct,
  matchedSources: Array.isArray(r.matchedSources) ? (r.matchedSources as unknown[]) : [],
  state: (r.state === 'complete' || r.state === 'incomplete' ? r.state : 'pending') as ResultState,
  checkedAt: r.checkedAt,
});

const toFlag = (f: FlagRow): AnomalyFlagData => ({
  kind: f.kind as AnomalyKind,
  detail: f.detail,
  observedAt: f.observedAt,
});

const toReport = (r: ReportRow): IntegrityReportData => ({
  id: r.id,
  tenantId: r.tenantId,
  submissionId: r.submissionId,
  assessmentId: r.assessmentId,
  riskLevel: r.riskLevel as RiskLevel,
  holdState: r.holdState as HoldState,
  originalityState: r.originalityState as OriginalityRollupState,
  acknowledgedBy: r.acknowledgedBy,
  results: r.results.map(toResult),
  flags: r.flags.map(toFlag),
});
