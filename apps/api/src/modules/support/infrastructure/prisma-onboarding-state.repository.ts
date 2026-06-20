import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { OnboardingStateRepository } from '../domain/ports';

const db = () => getClient('primary');

/** One `onboarding_state` row per (tenant, learner) holding only dismissal (054, FR-011). */
@Injectable()
export class PrismaOnboardingStateRepository implements OnboardingStateRepository {
  async isDismissed(tenantId: string, learnerId: string): Promise<boolean> {
    const row = await db().onboardingState.findUnique({
      where: { tenantId_learnerId: { tenantId, learnerId } },
    });
    return row?.dismissedAt != null;
  }

  async dismiss(tenantId: string, learnerId: string, id: string, now: Date): Promise<void> {
    await db().onboardingState.upsert({
      where: { tenantId_learnerId: { tenantId, learnerId } },
      create: { id, tenantId, learnerId, dismissedAt: now },
      update: { dismissedAt: now },
    });
  }
}
