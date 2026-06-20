import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import { AppConfigService } from '../../../config/app-config.service';
import type { Principal } from '../../auth/application/policy.service';
import { PolicyService } from '../../auth/application/policy.service';
import { EnrollmentsService } from '../../enrollments/application/enrollments.service';
import { SEAT_BILLING_PORT, TRIAL_REPOSITORY } from '../coupons-seats.tokens';
import {
  CouponsSeatsForbiddenError,
  CouponsSeatsNotFoundError,
  TrialAlreadyExistsError,
} from '../domain/errors';
import type { SeatBillingPort, TrialRepository } from '../domain/ports';
import type { TrialView } from '../domain/views';

const DAY_MS = 24 * 60 * 60 * 1000;

const toView = (t: {
  id: string;
  courseId: string;
  status: 'active' | 'lapsed' | 'converted';
  startsAt: Date;
  expiresAt: Date;
}): TrialView => ({
  trialId: t.id,
  courseId: t.courseId,
  status: t.status,
  startsAt: t.startsAt.toISOString(),
  expiresAt: t.expiresAt.toISOString(),
});

/**
 * Free-trial use cases (041, FR-011/012). A learner (or admin-on-behalf) starts a time-boxed trial of a
 * PAID course; access is granted via the entitlement chain + an enrollment, and lapses automatically at the
 * window end with NO auto-charge (the access decision is live; the sweep only materializes `lapsed`). At
 * most one trial per (tenant, learner, course). No HTTP/SQL here; the clock is injected for determinism.
 */
@Injectable()
export class TrialsService {
  constructor(
    @Inject(TRIAL_REPOSITORY) private readonly trials: TrialRepository,
    @Inject(SEAT_BILLING_PORT) private readonly billing: SeatBillingPort,
    private readonly enrollments: EnrollmentsService,
    private readonly policy: PolicyService,
    private readonly config: AppConfigService,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  async startTrial(
    actor: Principal,
    input: { courseId: string; learnerId?: string },
  ): Promise<TrialView> {
    const learnerId = input.learnerId ?? actor.accountId;
    // FR-015: a learner starts only their own trial; an admin may start on a learner's behalf.
    if (learnerId !== actor.accountId && !this.policy.canManageMembers(actor, actor.tenantId)) {
      throw new CouponsSeatsForbiddenError(
        'Only an administrator may start a trial for another learner',
      );
    }
    // A free course needs no trial — a paid product must exist (FR-011).
    const price = await this.billing.productPriceCents(actor.tenantId, input.courseId);
    if (price === null) throw new CouponsSeatsNotFoundError('No paid product for this course');

    const now = this.clock.now();
    const expiresAt = new Date(now.getTime() + this.config.trialDefaultDays * DAY_MS);
    const { trial, created } = await this.trials.create({
      id: this.ids.uuid(),
      tenantId: actor.tenantId,
      learnerId,
      courseId: input.courseId,
      startsAt: now,
      expiresAt,
    });
    // INV-TRIAL-ONE: a second trial of the same offering is refused (unique on tenant, learner, course).
    if (!created) throw new TrialAlreadyExistsError();

    // Grant access via the entitlement chain (the live trial is now visible) + enroll.
    const enrollment = await this.enrollments.enroll(actor, input.courseId, learnerId);
    await this.trials.setEnrollmentId(actor.tenantId, trial.id, enrollment.id);

    await this.audit.record({
      action: 'trial.started',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'trial',
      resourceId: trial.id,
      metadata: { courseId: input.courseId, learnerId, expiresAt: expiresAt.toISOString() },
      occurredAt: now,
    });
    return toView(trial);
  }

  /** The learner's own trials, with `active` computed live against `expiresAt > now`. */
  async listMine(actor: Principal): Promise<TrialView[]> {
    const rows = await this.trials.listForLearner(actor.tenantId, actor.accountId);
    const now = this.clock.now();
    return rows.map((t) =>
      toView({
        ...t,
        status:
          t.status === 'active' && t.expiresAt.getTime() <= now.getTime() ? 'lapsed' : t.status,
      }),
    );
  }

  /**
   * Flip every due active trial to `lapsed` and emit `TrialLapsed` (FR-012). Called by the scheduler sweep;
   * idempotent (a swept row is already lapsed next tick) and never auto-charges. Uses the supplied `now`.
   */
  async lapseDue(now: Date): Promise<number> {
    return this.trials.sweepDue(now);
  }
}
