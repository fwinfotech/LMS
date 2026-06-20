import type { AuditEventInput } from '@repo/shared';

/**
 * Feature 039 (T009) — typed interop audit-event constructors (FR-003/FR-004/FR-010/FR-011).
 * Mirrors integration-events.ts / clinical-events.ts: the parameter shapes carry FACTS / ids /
 * kind / counts / a sha256 contentHash / a PII-free reason code ONLY — NEVER a patient/learner/
 * client name, an email, a DOB, the clinical free-text, or the raw file/CSV bytes. The PII the
 * FORBIDDEN_KEY scrub does NOT catch (a name/email passed in a value) is OMITTED STRUCTURALLY:
 * these builders take only derived, PII-free facts. Every event flows through the UNCHANGED
 * AuditRecorder.record(event, tx) (the live 009 hash-chained store) in the SAME transaction as
 * the job/state write — no unaudited path, no parallel store (FR-004).
 *
 * Actor: ACCOUNT = an owner/admin-driven export request / import dry-run / apply; SYSTEM is not
 * used here (interop is admin-driven; there is no sweeper path in this slice).
 */

interface Ctx {
  organizationId: string;
  actorAccountId: string;
  correlationId: string;
}

function interopEvent(
  action: AuditEventInput['action'],
  p: Ctx & { targetType: string; targetId: string },
  extra: Partial<AuditEventInput> = {},
): AuditEventInput {
  return {
    organizationId: p.organizationId,
    actorType: 'ACCOUNT',
    actorAccountId: p.actorAccountId,
    action,
    targetType: p.targetType,
    targetId: p.targetId,
    correlationId: p.correlationId,
    ...extra,
  };
}

export const InteropEvents = {
  /** An export was requested (Owner/Admin → InteropExportJob). kind facts only, NO PII. */
  exportRequested: (
    p: Ctx & { jobId: string; kind: string },
  ): AuditEventInput =>
    interopEvent(
      'interop.export_requested',
      {
        ...p,
        targetType: 'InteropExportJob',
        targetId: p.jobId,
      },
      { newValue: { kind: p.kind, status: 'PENDING' } },
    ),

  /**
   * An export completed: the deterministic mock adapter produced + stored an encrypted
   * artifact. resultRef (the object-store key) + sha256 + counts only — NEVER the bytes.
   */
  exportCompleted: (
    p: Ctx & {
      jobId: string;
      kind: string;
      resultRef: string;
      resultSha256: string;
      recordCount: number;
      resultBytes: number;
    },
  ): AuditEventInput =>
    interopEvent(
      'interop.export_completed',
      {
        ...p,
        targetType: 'InteropExportJob',
        targetId: p.jobId,
      },
      {
        newValue: {
          kind: p.kind,
          status: 'COMPLETED',
          resultRef: p.resultRef,
          resultSha256: p.resultSha256,
          recordCount: p.recordCount,
          resultBytes: p.resultBytes,
        },
      },
    ),

  /** An export failed (a PII-free reason code). */
  exportFailed: (
    p: Ctx & { jobId: string; kind: string; failureCode: string },
  ): AuditEventInput =>
    interopEvent(
      'interop.export_failed',
      {
        ...p,
        targetType: 'InteropExportJob',
        targetId: p.jobId,
      },
      { newValue: { kind: p.kind, status: 'FAILED', failureCode: p.failureCode } },
    ),

  /**
   * An import dry-run validated the CSV row-by-row + reported per-row verdicts (counts only,
   * NO member/guest write — FR-007). NEVER an email/name.
   */
  importDryRun: (
    p: Ctx & {
      jobId: string;
      kind: string;
      totalRows: number;
      validRows: number;
      invalidRows: number;
    },
  ): AuditEventInput =>
    interopEvent(
      'interop.import_dry_run',
      {
        ...p,
        targetType: 'InteropImportJob',
        targetId: p.jobId,
      },
      {
        newValue: {
          kind: p.kind,
          status: 'DRY_RUN',
          totalRows: p.totalRows,
          validRows: p.validRows,
          invalidRows: p.invalidRows,
        },
      },
    ),

  /**
   * An import was applied idempotently: members/guests/enrollments created via the existing
   * flows (counts only — FR-008). NEVER an email/name.
   */
  importApplied: (
    p: Ctx & {
      jobId: string;
      kind: string;
      totalRows: number;
      appliedRows: number;
      skippedRows: number;
      invalidRows: number;
    },
  ): AuditEventInput =>
    interopEvent(
      'interop.import_applied',
      {
        ...p,
        targetType: 'InteropImportJob',
        targetId: p.jobId,
      },
      {
        newValue: {
          kind: p.kind,
          status: 'APPLIED',
          totalRows: p.totalRows,
          appliedRows: p.appliedRows,
          skippedRows: p.skippedRows,
          invalidRows: p.invalidRows,
        },
      },
    ),

  /** An import failed at the boundary (a PII-free reason code). */
  importFailed: (
    p: Ctx & { jobId: string; kind: string; failureCode: string },
  ): AuditEventInput =>
    interopEvent(
      'interop.import_failed',
      {
        ...p,
        targetType: 'InteropImportJob',
        targetId: p.jobId,
      },
      { newValue: { kind: p.kind, status: 'FAILED', failureCode: p.failureCode } },
    ),

  /**
   * A service-layer cross-tenant / state default-deny denial (the matrix invariant /
   * out-of-state attempt). A PII-free reason code only. The acted-on job id is the target.
   */
  accessDenied: (
    p: Ctx & { targetId: string; attempted: string; reason: string },
  ): AuditEventInput =>
    interopEvent(
      'interop.access_denied',
      {
        ...p,
        targetType: 'InteropJob',
        targetId: p.targetId,
      },
      { newValue: { attempted: p.attempted, reason: p.reason } },
    ),
} as const;

export type InteropEventConstructors = typeof InteropEvents;
