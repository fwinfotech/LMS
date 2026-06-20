import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type {
  SubjectData,
  SubjectDataEraser,
  SubjectDataProvider,
} from '../../consent/domain/ports';
import type { StoreKey } from '../../data-rights-completeness/domain/personal-data-stores';

const db = () => getClient('primary');

/**
 * Certificates PII adapter (037, store `certificates`). Exports a learner's issued per-course
 * certificates (020) AND their 051 spanning program credentials, and renders them unrecoverable on
 * erasure (each names the learner, so it is erased — the latch is a privacy fact about the subject, not
 * a third party's record).
 */
@Injectable()
export class CertificatesSubjectDataAdapter implements SubjectDataProvider, SubjectDataEraser {
  storeKey(): StoreKey {
    return 'certificates';
  }

  async collect(tenantId: string, subjectId: string): Promise<SubjectData> {
    const [certificates, programCredentials] = await Promise.all([
      db().certificate.findMany({ where: { tenantId, learnerId: subjectId } }),
      db().programCredential.findMany({ where: { tenantId, learnerId: subjectId } }),
    ]);
    return {
      source: 'certificates',
      data: {
        certificates: certificates.map((r) => ({
          courseId: r.courseId,
          serial: r.serial,
          status: r.status,
          issuedAt: r.issuedAt.toISOString(),
          revokedAt: r.revokedAt?.toISOString() ?? null,
        })),
        // 051 — a learner's spanning program-completion credentials.
        programCredentials: programCredentials.map((r) => ({
          programId: r.programId,
          serial: r.serial,
          issuedAt: r.issuedAt.toISOString(),
        })),
      },
    };
  }

  async erase(tenantId: string, subjectId: string): Promise<void> {
    await db().certificate.deleteMany({ where: { tenantId, learnerId: subjectId } });
    // 051 — the learner's program credentials name them too; erase them with the course certificates.
    await db().programCredential.deleteMany({ where: { tenantId, learnerId: subjectId } });
  }
}
