import { Inject, Injectable } from '@nestjs/common';
import type { Clock, IdGenerator } from '@repo/shared-kernel';

import { CLOCK, ID_GENERATOR } from '../../../common/tokens';
import { AssessmentsService } from '../../assessments/application/assessments.service';
import type { QuestionContent } from '../../assessments/domain/question';
import { validateQuestion } from '../../assessments/domain/question';
import type { Principal } from '../../auth/application/policy.service';
import { atLeast } from '../../auth/domain/role';
import type { BankItemListEntry } from '../domain/bank-item';
import { BankItemNotFoundError, QuestionBankForbiddenError } from '../domain/errors';
import { nextVersionNumber } from '../domain/pool-draw';
import type { BankItemRepository } from '../domain/ports';
import { BANK_ITEM_REPOSITORY } from '../question-bank.tokens';

interface ItemContentInput {
  type: string;
  prompt: string;
  options?: unknown[];
  correctAnswers?: unknown[];
  points?: number;
}

const itemView = (item: {
  id: string;
  tags: string[];
  current: { versionNumber: number; content: QuestionContent } | null;
}) => ({
  id: item.id,
  tags: item.tags,
  currentVersion: item.current
    ? {
        versionNumber: item.current.versionNumber,
        type: item.current.content.type,
        prompt: item.current.content.prompt,
        points: item.current.content.points,
      }
    : null,
});

/**
 * 044 question-bank authoring (FR-001/003/004/015). Org-scoped reusable item library: create (first
 * version), edit (append immutable version), tag, search, soft-delete, and snapshot-on-add / re-sync into a
 * draft assessment. Owner/admin only — non-instructors are refused (INV-11). Pure use case: no HTTP/SQL.
 */
@Injectable()
export class QuestionBankService {
  constructor(
    @Inject(BANK_ITEM_REPOSITORY) private readonly repo: BankItemRepository,
    private readonly assessments: AssessmentsService,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private assertAuthor(actor: Principal): void {
    // Authoring the org bank requires at least an instructor (course owner / org-admin). FR-015.
    if (!atLeast(actor.role, 'instructor')) throw new QuestionBankForbiddenError();
  }

  async createItem(actor: Principal, input: ItemContentInput & { tags?: string[] }) {
    this.assertAuthor(actor);
    const content = validateQuestion(input);
    const item = await this.repo.create({
      id: this.ids.uuid(),
      tenantId: actor.tenantId,
      authorId: actor.accountId,
      tags: (input.tags ?? []).map((t) => t.trim()).filter((t) => t.length > 0),
      versionId: this.ids.uuid(),
      content,
      now: this.clock.now(),
    });
    return itemView(item);
  }

  /** Append a new immutable version (FR-004). The repo bumps currentVersionId + emits BankItemVersioned. */
  async newVersion(actor: Principal, itemId: string, input: ItemContentInput) {
    this.assertAuthor(actor);
    const item = await this.repo.findById(actor.tenantId, itemId);
    if (!item) throw new BankItemNotFoundError('Bank item not found');
    const content = validateQuestion(input);
    const version = await this.repo.appendVersion({
      tenantId: actor.tenantId,
      bankItemId: itemId,
      versionId: this.ids.uuid(),
      versionNumber: nextVersionNumber(item.currentVersionNumber),
      content,
      now: this.clock.now(),
    });
    return {
      versionNumber: version.versionNumber,
      type: content.type,
      prompt: content.prompt,
      points: content.points,
    };
  }

  async updateTags(actor: Principal, itemId: string, tags: string[]) {
    this.assertAuthor(actor);
    const item = await this.repo.findById(actor.tenantId, itemId);
    if (!item) throw new BankItemNotFoundError('Bank item not found');
    await this.repo.updateTags(
      actor.tenantId,
      itemId,
      tags.map((t) => t.trim()).filter((t) => t.length > 0),
      this.clock.now(),
    );
  }

  async softDelete(actor: Principal, itemId: string) {
    this.assertAuthor(actor);
    const item = await this.repo.findById(actor.tenantId, itemId);
    if (!item) throw new BankItemNotFoundError('Bank item not found');
    await this.repo.softDelete(actor.tenantId, itemId, this.clock.now());
  }

  async searchItems(
    actor: Principal,
    opts: { tag?: string; q?: string; page?: number; pageSize?: number },
  ): Promise<{ items: BankItemListEntry[]; page: number; pageSize: number; total: number }> {
    const page = Math.max(1, opts.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, opts.pageSize ?? 20));
    const { items, total } = await this.repo.search({
      tenantId: actor.tenantId,
      ...(opts.tag !== undefined ? { tag: opts.tag } : {}),
      ...(opts.q !== undefined ? { q: opts.q } : {}),
      page,
      pageSize,
    });
    return { items, page, pageSize, total };
  }

  /** Snapshot-on-add: copy the CURRENT version of each item onto a draft assessment (FR-003/004). */
  async addToAssessment(actor: Principal, assessmentId: string, bankItemIds: string[]) {
    this.assertAuthor(actor);
    const versions = await this.repo.currentVersions(actor.tenantId, bankItemIds);
    const snapshots = bankItemIds.map((bankItemId) => {
      const v = versions.get(bankItemId);
      if (!v) throw new BankItemNotFoundError(`Bank item ${bankItemId} not found`);
      return { content: v.content, bankItemId, bankVersionId: v.id };
    });
    // AssessmentsService.applyBankSnapshots enforces course owner/admin + draft-only.
    return this.assessments.applyBankSnapshots(actor, assessmentId, snapshots);
  }

  /** Re-sync a snapshot question to the latest bank version — draft only (FR-004). */
  async resyncQuestion(actor: Principal, assessmentId: string, questionId: string) {
    this.assertAuthor(actor);
    const q = await this.assessments.getQuestion(actor, assessmentId, questionId);
    if (!q.bankItemId) throw new BankItemNotFoundError('Question is not bank-linked');
    const versions = await this.repo.currentVersions(actor.tenantId, [q.bankItemId]);
    const v = versions.get(q.bankItemId);
    if (!v) throw new BankItemNotFoundError('Bank item not found');
    return this.assessments.resyncBankQuestion(actor, assessmentId, questionId, v.content, v.id);
  }
}
