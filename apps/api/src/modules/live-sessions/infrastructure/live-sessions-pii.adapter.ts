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
 * 043 — the `live_classes` personal-data store contributor + eraser (037, Art. VI). Attendance records
 * (join/leave + attended duration) and a learner's recording PRESENCE reference a learner (PII) and so
 * must be exportable and erasable; the manifest completeness gate FAILS BOOT if this is not registered.
 *
 * On erasure a learner's attendance rows are deleted (the join/leave/duration are their personal data and
 * carry no value once erased) and any recording presence is dropped; the sessions themselves are retained
 * (org artifacts, no subject free-text). Audit records are never touched (append-only, Art. IX).
 */
@Injectable()
export class LiveSessionsPiiAdapter implements SubjectDataProvider, SubjectDataEraser {
  storeKey(): StoreKey {
    return 'live_classes';
  }

  async collect(tenantId: string, subjectId: string): Promise<SubjectData> {
    const attendance = await db().attendanceRecord.findMany({
      where: { tenantId, participantId: subjectId },
    });
    return {
      source: 'live_classes',
      data: {
        attendance: attendance.map((a) => ({
          sessionId: a.sessionId,
          joinedAt: a.joinedAt.toISOString(),
          leftAt: a.leftAt?.toISOString() ?? null,
          attendedSeconds: a.attendedSeconds,
        })),
      },
    };
  }

  async erase(tenantId: string, subjectId: string): Promise<void> {
    // Scrub the learner's attendance (their presence + duration is the personal data here). Recording
    // ASSETS are session-scoped, not per-participant, so there is no per-subject recording row to drop;
    // post-erasure recording ACCESS is already denied (the consent gate is fail-closed and an erased
    // subject is never "consented" — 009 isGranted returns false for an erased subject).
    await db().attendanceRecord.deleteMany({ where: { tenantId, participantId: subjectId } });
  }
}
