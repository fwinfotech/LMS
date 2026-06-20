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
 * Certificates PII adapter (037, store `certificates`). Exports a learner's issued certificates and
 * renders them unrecoverable on erasure (the certificate names the learner, so it is erased).
 */
@Injectable()
export class CertificatesSubjectDataAdapter implements SubjectDataProvider, SubjectDataEraser {
  storeKey(): StoreKey {
    return 'certificates';
  }

  async collect(tenantId: string, subjectId: string): Promise<SubjectData> {
    const rows = await db().certificate.findMany({ where: { tenantId, learnerId: subjectId } });
    return {
      source: 'certificates',
      data: rows.map((r) => ({
        courseId: r.courseId,
        serial: r.serial,
        status: r.status,
        issuedAt: r.issuedAt.toISOString(),
        revokedAt: r.revokedAt?.toISOString() ?? null,
      })),
    };
  }

  async erase(tenantId: string, subjectId: string): Promise<void> {
    await db().certificate.deleteMany({ where: { tenantId, learnerId: subjectId } });
  }
}
