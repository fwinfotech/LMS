import { Inject, Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { UserProfileRepository } from '../../users/domain/ports';
import { USER_PROFILE_REPOSITORY } from '../../users/users.tokens';
import type { OnboardingSignalsPort } from '../domain/ports';

const db = () => getClient('primary');

/**
 * Derives the three onboarding signals from already-recorded actions (054, D9, INV-5):
 *  - `hasProfile` — the learner has a profile with a display name (010).
 *  - `hasEnrollment` — the learner has ≥1 active enrollment (015).
 *  - `hasStartedLesson` — the learner has completed ≥1 lesson (016).
 *
 * All reads are tenant-scoped (Art. IV). The client cannot assert any of these — they are read, never
 * written, by this feature, so onboarding done-state stays consistent with the rest of the platform.
 */
@Injectable()
export class OnboardingSignalsAdapter implements OnboardingSignalsPort {
  constructor(@Inject(USER_PROFILE_REPOSITORY) private readonly profiles: UserProfileRepository) {}

  async hasProfile(tenantId: string, learnerId: string): Promise<boolean> {
    const profile = await this.profiles.findByAccountId(tenantId, learnerId);
    return profile != null && profile.displayName.trim().length > 0;
  }

  async hasEnrollment(tenantId: string, learnerId: string): Promise<boolean> {
    const count = await db().enrollment.count({
      where: { tenantId, learnerId, status: 'active' },
    });
    return count > 0;
  }

  async hasStartedLesson(tenantId: string, learnerId: string): Promise<boolean> {
    const count = await db().lessonCompletion.count({ where: { tenantId, learnerId } });
    return count > 0;
  }
}
