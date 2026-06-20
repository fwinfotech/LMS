import { HttpStatus, Inject, Injectable, Scope } from '@nestjs/common';
import { Prisma } from '@repo/database';
import type { InteropImportJob, PrismaClient } from '@repo/database';
import { AppException } from '../common/app.exception.js';
import type { RequestActor } from '../common/request-actor.js';
import { PRISMA } from '../database/database.module.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { CoursesAdminService } from '../courses/courses-admin.service.js';
import { GuestsService } from '../guests/guests.service.js';
import { InvitationsService } from '../invitations/invitations.service.js';
import { InteropEvents } from './audit/interop-events.js';
import {
  InteropCsvError,
  parseImportCsv,
  type ImportRowFields,
  type ParsedImportCsv,
  type ParsedImportRow,
} from './interop-csv.js';
import type {
  CreateImportDto,
  ImportJobDto,
  ImportJobListDto,
  ImportRowDto,
} from './dto/import.dto.js';

type RowOutcome = 'VALID' | 'INVALID' | 'APPLIED' | 'SKIPPED';

interface RowResult {
  rowIndex: number;
  rowSha256: string;
  outcome: RowOutcome;
  errorCode: string | null;
  createdRef: string | null;
}

/**
 * Feature 039 (T014) — the request-scoped IMPORT service (US2, FR-006…FR-012). `@OrgScoped` via
 * TenantPrismaService (every job/row read/write is org-bounded). The CSV is parsed + validated
 * row-by-row at the boundary (the pure interop-csv helper). A DRY-RUN writes NO member/guest/
 * enrollment row — it only records the per-row VALID/INVALID verdict (FR-007). An APPLY is
 * IDEMPOTENT: it creates members via InvitationsService (domain restriction + supersede +
 * already-in-org skip honored — never a raw account insert, FR-009), enrollments via
 * CoursesAdminService, and guests via GuestsService; an already-present subject is SKIPPED, and
 * re-applying the SAME CSV (same sourceSha256) returns the EXISTING APPLIED job — zero new rows
 * (the @@unique([organizationId, sourceSha256, dryRun]) natural key; SC-001). The per-row ledger
 * is PII-minimized (a row sha256 + a PII-free outcome/errorCode + a created reference id — never
 * the raw email/name; FR-010) and append-only (the DB trigger). Every import is audited PII-free
 * in the SAME tx as the job write (interop.import_dry_run|import_applied|import_failed; FR-004).
 */
@Injectable({ scope: Scope.REQUEST })
export class InteropImportService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly invitations: InvitationsService,
    private readonly guests: GuestsService,
    private readonly courses: CoursesAdminService,
    private readonly audit: AuditRecorder,
  ) {}

  /** Run a dry-run or an idempotent apply. */
  async createImport(
    actor: RequestActor,
    dto: CreateImportDto,
  ): Promise<ImportJobDto> {
    // Kind-required selectors (boundary validation, FR-006).
    if (dto.kind === 'STUDENT_ROSTER' && dto.cohortId === undefined) {
      throw new AppException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'INTEROP_VALIDATION_FAILED',
        'STUDENT_ROSTER requires a cohortId.',
      );
    }
    if (dto.kind === 'GUEST_LIST' && dto.meetingRef === undefined) {
      throw new AppException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'INTEROP_VALIDATION_FAILED',
        'GUEST_LIST requires a meetingRef.',
      );
    }

    // Parse + validate the CSV (pure; throws InteropCsvError on a whole-CSV failure).
    let parsed: ParsedImportCsv;
    try {
      parsed = parseImportCsv(dto.csv, dto.kind, this.env.interopImportMaxRows);
    } catch (error) {
      if (error instanceof InteropCsvError) {
        throw new AppException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'INTEROP_VALIDATION_FAILED',
          `The import CSV could not be parsed: ${error.code}.`,
        );
      }
      throw error;
    }

    // Idempotency: re-applying/re-validating the SAME CSV in the SAME mode returns the EXISTING
    // job (zero new rows; SC-001). The @@unique([org, sourceSha256, dryRun]) is the natural key.
    const existing = await this.tenantPrisma.tenant.interopImportJob.findFirst({
      where: { sourceSha256: parsed.sourceSha256, dryRun: dto.dryRun },
    });
    if (existing !== null) {
      return this.toImportJobDto(existing);
    }

    if (dto.dryRun) {
      return this.runDryRun(actor, dto, parsed);
    }
    return this.runApply(actor, dto, parsed);
  }

  // --- DRY-RUN (no member/guest/enrollment writes; FR-007) --------------------

  private async runDryRun(
    actor: RequestActor,
    dto: CreateImportDto,
    parsed: ParsedImportCsv,
  ): Promise<ImportJobDto> {
    const rows: RowResult[] = parsed.rows.map((r) => ({
      rowIndex: r.rowIndex,
      rowSha256: r.rowSha256,
      outcome: r.valid ? 'VALID' : 'INVALID',
      errorCode: r.valid ? null : r.errorCode,
      createdRef: null,
    }));

    const job = await this.persistJob(actor, dto, parsed, 'DRY_RUN', rows);
    return this.toImportJobDto(job, rows);
  }

  // --- APPLY (idempotent; via the existing identity flows; FR-008/FR-009) -----

  private async runApply(
    actor: RequestActor,
    dto: CreateImportDto,
    parsed: ParsedImportCsv,
  ): Promise<ImportJobDto> {
    const results: RowResult[] = [];
    for (const row of parsed.rows) {
      results.push(await this.applyRow(actor, dto, row));
    }
    const job = await this.persistJob(actor, dto, parsed, 'APPLIED', results);
    return this.toImportJobDto(job, results);
  }

  private async applyRow(
    actor: RequestActor,
    dto: CreateImportDto,
    row: ParsedImportRow,
  ): Promise<RowResult> {
    const base = { rowIndex: row.rowIndex, rowSha256: row.rowSha256 };
    if (!row.valid) {
      return { ...base, outcome: 'INVALID', errorCode: row.errorCode, createdRef: null };
    }
    try {
      return await this.applyValidRow(actor, dto, row.fields, base);
    } catch (error) {
      // A domain rule refused the row (e.g. domain-restricted email) — INVALID with a PII-free
      // code; an already-present subject — SKIPPED (idempotency). Anything else re-throws.
      const mapped = mapApplyError(error);
      if (mapped === 'SKIPPED') {
        return { ...base, outcome: 'SKIPPED', errorCode: null, createdRef: null };
      }
      return { ...base, outcome: 'INVALID', errorCode: mapped, createdRef: null };
    }
  }

  private async applyValidRow(
    actor: RequestActor,
    dto: CreateImportDto,
    fields: ImportRowFields,
    base: { rowIndex: number; rowSha256: string },
  ): Promise<RowResult> {
    if (fields.kind === 'CLIENT_ROSTER') {
      // Pre-check already-present (a clean SKIPPED, the idempotency convergence). InvitationsService
      // also throws ALREADY_IN_ORGANIZATION which mapApplyError → SKIPPED catches.
      const member = await this.tenantPrisma.tenant.membership.findFirst({
        where: { status: 'ACTIVE', account: { email: fields.email } },
      });
      if (member !== null) {
        return { ...base, outcome: 'SKIPPED', errorCode: null, createdRef: null };
      }
      const { invitation } = await this.invitations.create(
        actor,
        fields.email,
        'PARTICIPANT',
      );
      return {
        ...base,
        outcome: 'APPLIED',
        errorCode: null,
        createdRef: invitation.id,
      };
    }

    if (fields.kind === 'STUDENT_ROSTER') {
      const cohortId = dto.cohortId as string;
      // Pre-check the (cohort, identity) row so a re-apply is a clean SKIPPED.
      const identityKey =
        fields.accountId !== null
          ? `acct:${fields.accountId}`
          : `guest:${slugifyName(fields.displayName)}`;
      const existing = await this.tenantPrisma.tenant.enrollment.findFirst({
        where: { cohortId, resolvedIdentityKey: identityKey },
      });
      if (existing !== null) {
        return { ...base, outcome: 'SKIPPED', errorCode: null, createdRef: null };
      }
      const enrollment = await this.courses.enroll(actor, cohortId, {
        displayName: fields.displayName,
        ...(fields.accountId !== null ? { accountId: fields.accountId } : {}),
      });
      return {
        ...base,
        outcome: 'APPLIED',
        errorCode: null,
        createdRef: enrollment.id,
      };
    }

    // GUEST_LIST — create a guest authorization scoped to the meeting ref (FR-008). Per-row
    // idempotency is at the JOB level (re-apply returns the existing APPLIED job; SC-001).
    const meetingRef = dto.meetingRef as string;
    const expiresAt = new Date(Date.now() + 7 * 86_400_000);
    const { authorization } = await this.guests.createAuthorization(
      actor,
      meetingRef,
      expiresAt,
    );
    return {
      ...base,
      outcome: 'APPLIED',
      errorCode: null,
      createdRef: authorization.id,
    };
  }

  // --- persistence + audit ---------------------------------------------------

  private async persistJob(
    actor: RequestActor,
    dto: CreateImportDto,
    parsed: ParsedImportCsv,
    status: 'DRY_RUN' | 'APPLIED',
    rows: readonly RowResult[],
  ): Promise<InteropImportJob> {
    const orgId = this.tenantPrisma.organizationId;
    const counts = tallyRows(rows);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const job = await tx.interopImportJob.create({
          data: {
            organizationId: orgId,
            kind: dto.kind,
            status,
            dryRun: dto.dryRun,
            sourceSha256: parsed.sourceSha256,
            totalRows: parsed.totalRows,
            validRows: parsed.validRows,
            invalidRows: counts.invalid,
            appliedRows: counts.applied,
            skippedRows: counts.skipped,
            requestedByAccountId: actor.accountId,
            correlationId: actor.correlationId,
          },
        });
        if (rows.length > 0) {
          await tx.interopImportRow.createMany({
            data: rows.map((r) => ({
              organizationId: orgId,
              jobId: job.id,
              rowIndex: r.rowIndex,
              rowSha256: r.rowSha256,
              outcome: r.outcome,
              errorCode: r.errorCode,
              createdRef: r.createdRef,
              correlationId: actor.correlationId,
            })),
          });
        }
        await this.audit.record(
          status === 'DRY_RUN'
            ? InteropEvents.importDryRun({
                organizationId: orgId,
                actorAccountId: actor.accountId,
                correlationId: actor.correlationId,
                jobId: job.id,
                kind: dto.kind,
                totalRows: parsed.totalRows,
                validRows: parsed.validRows,
                invalidRows: counts.invalid,
              })
            : InteropEvents.importApplied({
                organizationId: orgId,
                actorAccountId: actor.accountId,
                correlationId: actor.correlationId,
                jobId: job.id,
                kind: dto.kind,
                totalRows: parsed.totalRows,
                appliedRows: counts.applied,
                skippedRows: counts.skipped,
                invalidRows: counts.invalid,
              }),
          tx,
        );
        return job;
      });
    } catch (error) {
      // A concurrent identical import won the unique key — return the standing job (idempotency).
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const won = await this.tenantPrisma.tenant.interopImportJob.findFirst({
          where: { sourceSha256: parsed.sourceSha256, dryRun: dto.dryRun },
        });
        if (won !== null) return won;
      }
      throw error;
    }
  }

  // --- reads -----------------------------------------------------------------

  async listImports(): Promise<ImportJobListDto> {
    const rows = await this.tenantPrisma.tenant.interopImportJob.findMany({
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return {
      items: rows.map((j) => ({
        id: j.id,
        kind: j.kind,
        status: j.status,
        dryRun: j.dryRun,
        totalRows: j.totalRows,
        validRows: j.validRows,
        invalidRows: j.invalidRows,
        appliedRows: j.appliedRows,
        skippedRows: j.skippedRows,
        createdAt: j.createdAt.toISOString(),
      })),
    };
  }

  async getImport(jobId: string): Promise<ImportJobDto> {
    const job = await this.tenantPrisma.tenant.interopImportJob.findFirst({
      where: { id: jobId },
    });
    if (job === null) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'INTEROP_NOT_FOUND',
        'No such import job in this organization.',
      );
    }
    return this.toImportJobDto(job);
  }

  private async toImportJobDto(
    job: InteropImportJob,
    rowsOverride?: readonly RowResult[],
  ): Promise<ImportJobDto> {
    const rowDtos: ImportRowDto[] =
      rowsOverride !== undefined
        ? rowsOverride.map((r) => ({
            rowIndex: r.rowIndex,
            rowSha256: r.rowSha256,
            outcome: r.outcome,
            errorCode: r.errorCode,
            createdRef: r.createdRef,
          }))
        : (
            await this.tenantPrisma.tenant.interopImportRow.findMany({
              where: { jobId: job.id },
              orderBy: { rowIndex: 'asc' },
            })
          ).map((r) => ({
            rowIndex: r.rowIndex,
            rowSha256: r.rowSha256,
            outcome: r.outcome,
            errorCode: r.errorCode,
            createdRef: r.createdRef,
          }));

    return {
      id: job.id,
      kind: job.kind,
      status: job.status,
      dryRun: job.dryRun,
      sourceSha256: job.sourceSha256,
      totalRows: job.totalRows,
      validRows: job.validRows,
      invalidRows: job.invalidRows,
      appliedRows: job.appliedRows,
      skippedRows: job.skippedRows,
      failureCode: job.failureCode,
      rows: rowDtos,
      createdAt: job.createdAt.toISOString(),
    };
  }
}

function tallyRows(rows: readonly RowResult[]): {
  invalid: number;
  applied: number;
  skipped: number;
} {
  let invalid = 0;
  let applied = 0;
  let skipped = 0;
  for (const r of rows) {
    if (r.outcome === 'INVALID') invalid += 1;
    else if (r.outcome === 'APPLIED') applied += 1;
    else if (r.outcome === 'SKIPPED') skipped += 1;
  }
  return { invalid, applied, skipped };
}

/**
 * Map a domain-flow exception to a per-row outcome. ALREADY_IN_ORGANIZATION / COURSE_CONFLICT
 * (a re-enroll convergence) → 'SKIPPED' (idempotency). ORG_DOMAIN_RESTRICTED → a PII-free
 * 'DOMAIN_RESTRICTED' INVALID code (FR-009 — the domain rule is honored). Anything else
 * re-throws (a programming/infra error must not be silently swallowed).
 */
function mapApplyError(error: unknown): 'SKIPPED' | string {
  if (error instanceof AppException) {
    switch (error.code) {
      case 'ALREADY_IN_ORGANIZATION':
        return 'SKIPPED';
      case 'COURSE_CONFLICT':
        return 'SKIPPED';
      case 'ORG_DOMAIN_RESTRICTED':
        return 'DOMAIN_RESTRICTED';
      case 'COHORT_FULL':
        return 'COHORT_FULL';
      default:
        throw error;
    }
  }
  throw error;
}

/** Mirror CoursesAdminService's guest identity-key derivation EXACTLY (the @@unique([cohort, key])). */
function slugifyName(displayName: string): string {
  return displayName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}
