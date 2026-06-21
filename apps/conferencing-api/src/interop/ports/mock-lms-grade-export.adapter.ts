import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';

import { PRISMA } from '../../database/database.module.js';
import type { ExportArtifact } from './fhir-export.port.js';
import {
  LMS_GRADE_EXPORT_PORT,
  type LmsGradeExportInput,
  type LmsGradeExportPort,
} from './lms-grade-export.port.js';

export { LMS_GRADE_EXPORT_PORT };

/**
 * Feature 039 (T012) — the deterministic, network-free LmsGradeExportPort binding. Reads the
 * 037 cohort-completion control plane via the RAW PrismaClient scoping by organizationId
 * EXPLICITLY (a singleton adapter has no request scope — the 013 attendance-derivation
 * precedent; tenant isolation is enforced by the WHERE clause). Assembles an AGS-style grade
 * file: one line-item per CohortCompletion carrying the resolvedIdentityKey (a pseudonym), the
 * PASSED|FAILED outcome, a normalized score (100 for PASSED, 0 for FAILED), the credit value,
 * the optional grade label, and the PII-free derivation summary (sessionsTotal / sessionsAttended
 * / attendancePercent). NEVER the learner displayName, email, or any contact PII.
 *
 * Deterministic: line-items are sorted by resolvedIdentityKey and emitted with stable key order,
 * so the SAME source state yields byte-identical output.
 */
@Injectable()
export class MockLmsGradeExportAdapter implements LmsGradeExportPort {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async produce(input: LmsGradeExportInput): Promise<ExportArtifact> {
    // Verify the cohort belongs to the org (never leak a cross-tenant cohort's completions).
    const cohort = await this.prisma.cohort.findFirst({
      where: { organizationId: input.organizationId, id: input.cohortId },
    });

    const completions =
      cohort === null
        ? []
        : await this.prisma.cohortCompletion.findMany({
            where: {
              organizationId: input.organizationId,
              cohortId: cohort.id,
            },
            orderBy: [{ resolvedIdentityKey: 'asc' }],
          });

    const lineItems = completions.map((c) => {
      const derivation = parseDerivation(c.derivation);
      return {
        learnerKey: c.resolvedIdentityKey, // a pseudonym ('acct:<id>' | 'guest:<slug>') — NOT a name
        outcome: c.outcome,
        scoreGiven: c.outcome === 'PASSED' ? 100 : 0,
        scoreMaximum: 100,
        creditValue: c.creditValue,
        ...(c.grade !== null ? { grade: c.grade } : {}),
        ...(derivation !== null ? { derivation } : {}),
      };
    });

    const file = {
      lineItemContainer: 'urn:videomeet:interop:lms-grade-passback',
      organizationId: input.organizationId,
      cohortId: input.cohortId,
      lineItemCount: lineItems.length,
      lineItems,
    };

    const bytes = new TextEncoder().encode(JSON.stringify(file));
    return {
      bytes,
      recordCount: lineItems.length,
      contentType: 'application/json',
    };
  }
}

interface DerivationFacts {
  sessionsTotal: number;
  sessionsAttended: number;
  attendancePercent: number;
}

function parseDerivation(value: unknown): DerivationFacts | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const v = value as Record<string, unknown>;
  const sessionsTotal = v['sessionsTotal'];
  const sessionsAttended = v['sessionsAttended'];
  const attendancePercent = v['attendancePercent'];
  if (
    typeof sessionsTotal !== 'number' ||
    typeof sessionsAttended !== 'number' ||
    typeof attendancePercent !== 'number'
  ) {
    return null;
  }
  return { sessionsTotal, sessionsAttended, attendancePercent };
}
