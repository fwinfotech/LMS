import { Inject, Injectable } from '@nestjs/common';
import type { Clock, IdGenerator } from '@repo/shared-kernel';

import { CLOCK, ID_GENERATOR } from '../../../common/tokens';
import { AssessmentsService } from '../../assessments/application/assessments.service';
import type { Principal } from '../../auth/application/policy.service';
import { atLeast } from '../../auth/domain/role';
import { BankItemNotFoundError, QuestionBankForbiddenError } from '../domain/errors';
import { assertSufficient } from '../domain/pool-draw';
import type {
  AttemptSelectionData,
  AttemptSelectionRepository,
  PoolRepository,
} from '../domain/ports';
import { ATTEMPT_SELECTION_REPOSITORY, POOL_REPOSITORY } from '../question-bank.tokens';

export interface ConfigureSectionInput {
  poolId?: string;
  selectorTag?: string;
  bankItemIds?: string[];
  name?: string;
  drawCount: number;
}

/**
 * 044 pools (FR-005/006/007). Configure a pool-backed section on an assessment (with sufficiency check),
 * remove it, and draw a fixed selection bound to a submission attempt (idempotent, INV-4). Owner/admin only.
 */
@Injectable()
export class PoolService {
  constructor(
    @Inject(POOL_REPOSITORY) private readonly pools: PoolRepository,
    @Inject(ATTEMPT_SELECTION_REPOSITORY)
    private readonly selections: AttemptSelectionRepository,
    private readonly assessments: AssessmentsService,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private assertAuthor(actor: Principal): void {
    if (!atLeast(actor.role, 'instructor')) throw new QuestionBankForbiddenError();
  }

  /**
   * Configure the pool section: either attach an existing pool, or create a pool inline (by tag or an
   * explicit bank-item set) and attach it. Asserts the pool holds ≥ drawCount eligible items (FR-006).
   */
  async configureSection(actor: Principal, assessmentId: string, input: ConfigureSectionInput) {
    this.assertAuthor(actor);
    let poolId = input.poolId;
    if (!poolId) {
      const created = await this.pools.create({
        id: this.ids.uuid(),
        tenantId: actor.tenantId,
        authorId: actor.accountId,
        name: input.name ?? 'Pool',
        selectorTag: input.selectorTag ?? null,
        drawCount: input.drawCount,
        bankItemIds: input.bankItemIds ?? [],
        now: this.clock.now(),
      });
      poolId = created.id;
    } else {
      const existing = await this.pools.findById(actor.tenantId, poolId);
      if (!existing) throw new BankItemNotFoundError('Pool not found');
    }
    const eligibleCount = await this.pools.eligibleCount(actor.tenantId, poolId);
    assertSufficient(input.drawCount, eligibleCount); // throws PoolShortfallError (409)
    // draft-only + course owner/admin enforced inside AssessmentsService
    await this.assessments.setPoolSection(actor, assessmentId, poolId, input.drawCount);
    return { poolId, drawCount: input.drawCount, eligibleCount };
  }

  async removeSection(actor: Principal, assessmentId: string) {
    this.assertAuthor(actor);
    await this.assessments.removePoolSection(actor, assessmentId);
  }

  /**
   * Draw N items for an attempt, fixed-per-attempt (FR-007, INV-4). Returns the existing AttemptSelection
   * if one was already drawn for this (submission, pool); otherwise draws once and persists. The draw is
   * server-side (`ORDER BY random()`) in the repository — NO Math.random in code under test.
   */
  async drawForAttempt(
    tenantId: string,
    submissionId: string,
    poolId: string,
    candidateQuestionIds: readonly string[],
    drawCount: number,
  ): Promise<AttemptSelectionData> {
    const existing = await this.selections.find(tenantId, submissionId, poolId);
    if (existing) return existing;
    return this.selections.drawAndPersist({
      id: this.ids.uuid(),
      tenantId,
      submissionId,
      poolId,
      candidateQuestionIds,
      drawCount,
      now: this.clock.now(),
    });
  }
}
