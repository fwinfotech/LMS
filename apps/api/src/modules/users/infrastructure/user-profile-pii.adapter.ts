import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type {
  SubjectData,
  SubjectDataEraser,
  SubjectDataProvider,
} from '../../consent/domain/ports';

const db = () => getClient('primary');

/**
 * Registers the user profile as a personal-data source with 009: it contributes to a subject's export
 * and is pseudonymized on erasure (FR-015) so profile PII does not survive an erasure request.
 */
@Injectable()
export class UserProfilePiiAdapter implements SubjectDataProvider, SubjectDataEraser {
  async collect(tenantId: string, subjectId: string): Promise<SubjectData> {
    const p = await db().userProfile.findFirst({ where: { accountId: subjectId, tenantId } });
    return {
      source: 'profile',
      data: p
        ? {
            displayName: p.displayName,
            avatarUrl: p.avatarUrl,
            phone: p.phone,
            dateOfBirth: p.dateOfBirth ? p.dateOfBirth.toISOString().slice(0, 10) : null,
            locale: p.locale,
            timezone: p.timezone,
            notifications: { email: p.notifyEmail, push: p.notifyPush, inApp: p.notifyInApp },
          }
        : null,
    };
  }

  async erase(tenantId: string, subjectId: string, now: Date): Promise<void> {
    await db().userProfile.updateMany({
      where: { accountId: subjectId, tenantId },
      // DOB is scrubbed alongside the rest of the profile PII on erasure (036, FR-010).
      data: {
        displayName: 'Erased member',
        avatarUrl: null,
        phone: null,
        dateOfBirth: null,
        deletedAt: now,
      },
    });
  }
}
