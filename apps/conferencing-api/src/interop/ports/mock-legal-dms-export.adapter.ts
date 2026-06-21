import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';

import { PRISMA } from '../../database/database.module.js';
import type { ExportArtifact } from './fhir-export.port.js';
import {
  LEGAL_DMS_EXPORT_PORT,
  type LegalDmsExportInput,
  type LegalDmsExportPort,
} from './legal-dms-export.port.js';

export { LEGAL_DMS_EXPORT_PORT };

/**
 * Feature 039 (T011) — the deterministic, network-free LegalDmsExportPort binding. Reads the
 * 010 files + 036 matter control plane via the RAW PrismaClient scoping by organizationId
 * EXPLICITLY (a singleton adapter has no request scope — the sweeper precedent; tenant isolation
 * is enforced by the WHERE clause). Assembles a PII-MINIMIZED DMS manifest:
 *   - one document entry per File (active version): id / declaredType / sizeBytes / contentHash /
 *     versionSequence / the keyed meetingId — NEVER the displayName beyond an id, NEVER bytes;
 *   - when a matterId selector is present, the matter's reference number + linked file ids +
 *     exhibit numbers (the gap-free §65B evidence references) — NEVER a case-party name.
 *
 * Deterministic: entries are sorted by (fileId, versionSequence) and emitted with stable key
 * order, so the SAME source state yields byte-identical output. The encrypted file blob is NEVER
 * read (only its contentHash + sizeBytes ride the manifest).
 */
@Injectable()
export class MockLegalDmsExportAdapter implements LegalDmsExportPort {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async produce(input: LegalDmsExportInput): Promise<ExportArtifact> {
    // When a matter selector is present, restrict to the files LINKED to that matter.
    let fileIdFilter: string[] | null = null;
    let matterFacts: Record<string, unknown> | null = null;
    if (input.matterId !== null) {
      const matter = await this.prisma.matter.findFirst({
        where: { organizationId: input.organizationId, id: input.matterId },
      });
      if (matter === null) {
        // A foreign / nonexistent matter → an empty, valid manifest (the caller surfaces 404
        // at the controller; here we never leak a cross-tenant row).
        fileIdFilter = [];
      } else {
        const links = await this.prisma.matterLink.findMany({
          where: {
            organizationId: input.organizationId,
            matterId: matter.id,
            linkType: 'FILE',
          },
          orderBy: { createdAt: 'asc' },
        });
        const exhibits = await this.prisma.exhibit.findMany({
          where: { organizationId: input.organizationId, matterId: matter.id },
          orderBy: { exhibitNumber: 'asc' },
        });
        fileIdFilter = links.map((l) => l.targetId);
        matterFacts = {
          matterId: matter.id,
          referenceNumber: matter.referenceNumber,
          referenceYear: matter.referenceYear,
          status: matter.status,
          linkedFileCount: links.length,
          exhibits: exhibits.map((e) => ({
            exhibitNumber: e.exhibitNumber,
            exhibitMark: e.exhibitMark,
            sourceType: e.sourceType,
            sourceId: e.sourceId,
            sourceContentHash: e.sourceContentHash,
          })),
        };
      }
    }

    const files =
      fileIdFilter !== null && fileIdFilter.length === 0
        ? []
        : await this.prisma.file.findMany({
            where: {
              organizationId: input.organizationId,
              lifecycleState: 'ACTIVE',
              ...(fileIdFilter !== null ? { id: { in: fileIdFilter } } : {}),
            },
            orderBy: [{ id: 'asc' }],
          });

    const fileIds = files.map((f) => f.id);
    const versions =
      fileIds.length === 0
        ? []
        : await this.prisma.fileVersion.findMany({
            where: {
              organizationId: input.organizationId,
              fileId: { in: fileIds },
            },
            orderBy: [{ fileId: 'asc' }, { versionSequence: 'desc' }],
          });

    // The current (highest-sequence) version per file (deterministic).
    const currentByFile = new Map<string, (typeof versions)[number]>();
    for (const v of versions) {
      if (!currentByFile.has(v.fileId)) currentByFile.set(v.fileId, v);
    }

    const documents = files
      .map((file) => {
        const current = currentByFile.get(file.id);
        return {
          fileId: file.id,
          meetingId: file.meetingId,
          declaredType: file.declaredType,
          versionSequence: current?.versionSequence ?? null,
          sizeBytes: current?.sizeBytes ?? null,
          contentHash: current?.contentHash ?? null, // integrity proof — NEVER the bytes
        };
      })
      .sort((a, b) => (a.fileId < b.fileId ? -1 : a.fileId > b.fileId ? 1 : 0));

    const manifest = {
      manifestType: 'urn:videomeet:interop:legal-dms-export',
      organizationId: input.organizationId,
      ...(matterFacts !== null ? { matter: matterFacts } : {}),
      documentCount: documents.length,
      documents,
    };

    const bytes = new TextEncoder().encode(JSON.stringify(manifest));
    return {
      bytes,
      recordCount: documents.length,
      contentType: 'application/json',
    };
  }
}
