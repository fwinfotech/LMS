import { Inject, Injectable } from '@nestjs/common';
import type { Clock, IdGenerator } from '@repo/shared-kernel';

import { CLOCK, ID_GENERATOR } from '../../../common/tokens';
import type { Principal } from '../../auth/application/policy.service';
import { SupportStaffForbiddenError } from '../domain/errors';
import type { FeedbackRecord, FeedbackRepository } from '../domain/ports';
import type { FeedbackKind } from '../domain/value-objects';
import { FEEDBACK_REPOSITORY } from '../support.tokens';
import { SupportPolicy } from './support.policy';

/**
 * Feedback use cases (054). A feedback item is fire-and-forget — no assignee, no status lifecycle, no
 * SLA, and it NEVER appears in the ticket queue (FR-012/018). Any signed-in member submits; only staff
 * read the flat list.
 */
@Injectable()
export class FeedbackService {
  constructor(
    @Inject(FEEDBACK_REPOSITORY) private readonly repo: FeedbackRepository,
    private readonly policy: SupportPolicy,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  submit(actor: Principal, kind: FeedbackKind, message: string): Promise<FeedbackRecord> {
    return this.repo.submit({
      id: this.ids.uuid(),
      tenantId: actor.tenantId,
      authorId: actor.accountId,
      kind,
      message,
      now: this.clock.now(),
    });
  }

  async list(
    actor: Principal,
    opts: { kind?: FeedbackKind; page?: number; limit?: number },
  ): Promise<{ items: FeedbackRecord[]; page: number; limit: number; total: number }> {
    if (!this.policy.canStaff(actor, actor.tenantId)) throw new SupportStaffForbiddenError();
    const page = Math.max(1, opts.page ?? 1);
    const limit = Math.min(100, Math.max(1, opts.limit ?? 20));
    const { items, total } = await this.repo.list({
      tenantId: actor.tenantId,
      ...(opts.kind ? { kind: opts.kind } : {}),
      page,
      limit,
    });
    return { items, page, limit, total };
  }
}
