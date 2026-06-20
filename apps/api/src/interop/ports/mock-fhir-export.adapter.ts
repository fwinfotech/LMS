import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import { PRISMA } from '../../database/database.module.js';
import {
  FHIR_EXPORT_PORT,
  type ExportArtifact,
  type FhirExportInput,
  type FhirExportPort,
} from './fhir-export.port.js';

export { FHIR_EXPORT_PORT };

/**
 * Feature 039 (T010) — the deterministic, network-free FhirExportPort binding. Reads the 035
 * clinical control plane via the RAW PrismaClient scoping by organizationId EXPLICITLY (a
 * singleton adapter has no request scope — the 013 attendance-derivation / sweeper precedent;
 * tenant isolation is enforced by the WHERE clause). Assembles a minimal FHIR-R4 Bundle:
 *   - one Patient resource per distinct subjectKey (a pseudonym identifier — NEVER a name/DOB);
 *   - one Encounter per ClinicalRecord that references a meeting (id reference only);
 *   - one Observation per ClinicalNoteVersion that carries a structuredScore (the PII-free
 *     totalScore + severityBand) and/or per validated ICD-10 code (a Condition-style coding).
 *
 * Deterministic: resources are sorted by (subjectKey, recordType, createdAt, id) and the JSON is
 * emitted with stable key order, so the SAME source state yields byte-identical output (the
 * sha256 is reproducible — SC: export deterministic). PII-MINIMIZED: ids / subjectKey
 * pseudonyms / recordType / counts / contentHash / structuredScore / ICD-10 codes ONLY. The
 * encrypted body blob is NEVER read (only its contentHash rides the Observation).
 */
@Injectable()
export class MockFhirExportAdapter implements FhirExportPort {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async produce(input: FhirExportInput): Promise<ExportArtifact> {
    const records = await this.prisma.clinicalRecord.findMany({
      where: {
        organizationId: input.organizationId,
        ...(input.subjectKey !== null ? { subjectKey: input.subjectKey } : {}),
      },
      orderBy: [
        { subjectKey: 'asc' },
        { recordType: 'asc' },
        { createdAt: 'asc' },
        { id: 'asc' },
      ],
    });

    const recordIds = records.map((r) => r.id);
    const versions =
      recordIds.length === 0
        ? []
        : await this.prisma.clinicalNoteVersion.findMany({
            where: {
              organizationId: input.organizationId,
              recordId: { in: recordIds },
            },
            orderBy: [
              { recordId: 'asc' },
              { versionSequence: 'asc' },
              { id: 'asc' },
            ],
          });

    const versionsByRecord = new Map<string, typeof versions>();
    for (const v of versions) {
      const list = versionsByRecord.get(v.recordId) ?? [];
      list.push(v);
      versionsByRecord.set(v.recordId, list);
    }

    const entries: Array<Record<string, unknown>> = [];

    // Patient resources (one per distinct subjectKey — a pseudonym only, NO name/DOB).
    const seenSubjects = new Set<string>();
    for (const record of records) {
      if (seenSubjects.has(record.subjectKey)) continue;
      seenSubjects.add(record.subjectKey);
      entries.push({
        resource: {
          resourceType: 'Patient',
          id: pseudonymId('patient', record.subjectKey),
          identifier: [
            {
              system: 'urn:videomeet:interop:subject-key',
              value: record.subjectKey, // a pseudonym ('acct:<id>' | 'guest:<id>') — NOT a name
            },
          ],
        },
      });
    }

    // Encounter + Observation resources per record / version.
    for (const record of records) {
      if (record.meetingId !== null) {
        entries.push({
          resource: {
            resourceType: 'Encounter',
            id: `encounter-${record.id}`,
            status: 'finished',
            subject: { reference: `Patient/${pseudonymId('patient', record.subjectKey)}` },
            meetingReference: record.meetingId,
            recordType: record.recordType,
          },
        });
      }
      const recVersions = versionsByRecord.get(record.id) ?? [];
      for (const version of recVersions) {
        const score = parseStructuredScore(version.structuredScore);
        const codes = parseIcd10(version.icd10Codes);
        if (score === null && codes.length === 0) continue;
        entries.push({
          resource: {
            resourceType: 'Observation',
            id: `observation-${version.id}`,
            status: 'final',
            subject: { reference: `Patient/${pseudonymId('patient', record.subjectKey)}` },
            recordType: record.recordType,
            versionSequence: version.versionSequence,
            contentHash: version.contentHash, // integrity proof — NEVER the body bytes
            ...(score !== null
              ? {
                  valueScore: {
                    instrumentId: score.instrumentId,
                    totalScore: score.totalScore,
                    severityBand: score.severityBand,
                  },
                }
              : {}),
            ...(codes.length > 0
              ? { code: { coding: codes.map((c) => ({ system: 'icd-10', code: c })) } }
              : {}),
          },
        });
      }
    }

    const bundle = {
      resourceType: 'Bundle',
      type: 'collection',
      meta: {
        source: 'urn:videomeet:interop:fhir-export',
        organizationId: input.organizationId,
        ...(input.subjectKey !== null ? { subjectKey: input.subjectKey } : {}),
      },
      total: entries.length,
      entry: entries,
    };

    const bytes = new TextEncoder().encode(JSON.stringify(bundle));
    return {
      bytes,
      recordCount: entries.length,
      contentType: 'application/fhir+json',
    };
  }
}

/** A stable, deterministic pseudonym id (no PII — derived from the already-pseudonymous key). */
function pseudonymId(prefix: string, subjectKey: string): string {
  return `${prefix}-${subjectKey.replace(/[^a-zA-Z0-9-]/g, '_')}`;
}

interface StructuredScore {
  instrumentId: string;
  totalScore: number;
  severityBand: string;
}

function parseStructuredScore(value: unknown): StructuredScore | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const v = value as Record<string, unknown>;
  const instrumentId = v['instrumentId'];
  const totalScore = v['totalScore'];
  const severityBand = v['severityBand'];
  if (
    typeof instrumentId !== 'string' ||
    typeof totalScore !== 'number' ||
    typeof severityBand !== 'string'
  ) {
    return null;
  }
  return { instrumentId, totalScore, severityBand };
}

function parseIcd10(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((c): c is string => typeof c === 'string');
}
