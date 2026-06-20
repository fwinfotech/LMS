import { Inject, Injectable } from '@nestjs/common';
import type { Clock, IdGenerator } from '@repo/shared-kernel';

import { CLOCK, ID_GENERATOR } from '../../../common/tokens';
import type { Principal } from '../../auth/application/policy.service';
import { ChecklistNotCompleteError } from '../domain/errors';
import { deriveChecklist, type OnboardingChecklist } from '../domain/onboarding';
import type { OnboardingSignalsPort, OnboardingStateRepository } from '../domain/ports';
import { ONBOARDING_SIGNALS, ONBOARDING_STATE_REPOSITORY } from '../support.tokens';

/**
 * Onboarding checklist use cases (054). Step completion is DERIVED on read from already-recorded
 * signals (010/015/016) — the client cannot mark a step done (INV ONBOARDING-DONE-IS-DERIVED). Only
 * `dismissedAt` is writable, and only once the checklist is complete (FR-011). The step set is a fixed
 * platform default for every org (FR-017).
 */
@Injectable()
export class OnboardingService {
  constructor(
    @Inject(ONBOARDING_STATE_REPOSITORY) private readonly state: OnboardingStateRepository,
    @Inject(ONBOARDING_SIGNALS) private readonly signals: OnboardingSignalsPort,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async getChecklist(actor: Principal): Promise<OnboardingChecklist> {
    const [hasProfile, hasEnrollment, hasStartedLesson, dismissed] = await Promise.all([
      this.signals.hasProfile(actor.tenantId, actor.accountId),
      this.signals.hasEnrollment(actor.tenantId, actor.accountId),
      this.signals.hasStartedLesson(actor.tenantId, actor.accountId),
      this.state.isDismissed(actor.tenantId, actor.accountId),
    ]);
    return deriveChecklist({ hasProfile, hasEnrollment, hasStartedLesson }, dismissed);
  }

  /** Dismiss the checklist — only allowed once complete (FR-011); idempotent on (tenant, learner). */
  async dismiss(actor: Principal): Promise<void> {
    const checklist = await this.getChecklist(actor);
    if (!checklist.complete) throw new ChecklistNotCompleteError();
    if (checklist.dismissed) return; // already dismissed — idempotent no-op
    await this.state.dismiss(actor.tenantId, actor.accountId, this.ids.uuid(), this.clock.now());
  }
}
