import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import type { Principal } from '../../auth/application/policy.service';
import {
  ArticleNotFoundError,
  ArticleNotPublishableError,
  SupportStaffForbiddenError,
} from '../domain/errors';
import type {
  ArticleAdminView,
  ArticleTranslationInput,
  FaqView,
  HelpArticleRepository,
  HelpArticleView,
  HelpCategoryRow,
  HelpSearchResult,
} from '../domain/ports';
import { PRIMARY_LOCALE, resolveLocale } from '../domain/value-objects';
import { HELP_ARTICLE_REPOSITORY } from '../support.tokens';
import { SupportPolicy } from './support.policy';

export interface AuthorArticleInput {
  categoryId: string;
  slug: string;
  sortOrder?: number;
  translations: readonly ArticleTranslationInput[];
}

/**
 * Help center / FAQ use cases (054). READER reads are SIGNED-IN ORG MEMBERS ONLY (every method takes the
 * authenticated actor's tenant — there is no anonymous/public path, FR-015) and return only PUBLISHED,
 * non-deleted content in the resolved locale with `en` fallback (INV READER-SEES-ONLY-PUBLISHED).
 * STAFF authoring (gated to `canStaff`) writes a tamper-evident audit record on publish/unpublish (D8).
 */
@Injectable()
export class HelpService {
  constructor(
    @Inject(HELP_ARTICLE_REPOSITORY) private readonly repo: HelpArticleRepository,
    private readonly policy: SupportPolicy,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  // ── reader (any signed-in member) ──────────────────────────────────────────

  async search(
    actor: Principal,
    opts: { term?: string; categoryId?: string; locale?: string; page?: number; limit?: number },
  ): Promise<{ items: HelpSearchResult[]; page: number; limit: number; total: number }> {
    const page = Math.max(1, opts.page ?? 1);
    const limit = Math.min(100, Math.max(1, opts.limit ?? 20));
    const { items, total } = await this.repo.search({
      tenantId: actor.tenantId,
      locale: resolveLocale(opts.locale),
      ...(opts.term ? { term: opts.term } : {}),
      ...(opts.categoryId ? { categoryId: opts.categoryId } : {}),
      page,
      limit,
    });
    return { items, page, limit, total };
  }

  async readArticle(actor: Principal, idOrSlug: string, locale?: string): Promise<HelpArticleView> {
    const view = await this.repo.readPublished(actor.tenantId, idOrSlug, resolveLocale(locale));
    if (!view) throw new ArticleNotFoundError();
    return view;
  }

  listCategories(actor: Principal): Promise<HelpCategoryRow[]> {
    return this.repo.listCategories(actor.tenantId);
  }

  listFaqs(actor: Principal, locale?: string): Promise<FaqView[]> {
    return this.repo.listFaqs(actor.tenantId, resolveLocale(locale));
  }

  // ── staff authoring ────────────────────────────────────────────────────────

  async authorArticle(actor: Principal, input: AuthorArticleInput): Promise<ArticleAdminView> {
    this.assertStaff(actor);
    return this.repo.upsertArticle({
      id: this.ids.uuid(),
      tenantId: actor.tenantId,
      categoryId: input.categoryId,
      slug: input.slug,
      sortOrder: input.sortOrder ?? 0,
      authorId: actor.accountId,
      translations: input.translations,
      now: this.clock.now(),
    });
  }

  async updateArticle(
    actor: Principal,
    id: string,
    input: AuthorArticleInput,
  ): Promise<ArticleAdminView> {
    this.assertStaff(actor);
    const existing = await this.repo.findArticle(actor.tenantId, id);
    if (!existing) throw new ArticleNotFoundError();
    return this.repo.upsertArticle({
      id,
      tenantId: actor.tenantId,
      categoryId: input.categoryId,
      slug: input.slug,
      sortOrder: input.sortOrder ?? existing.sortOrder,
      authorId: actor.accountId,
      translations: input.translations,
      now: this.clock.now(),
    });
  }

  async publish(actor: Principal, id: string): Promise<ArticleAdminView> {
    this.assertStaff(actor);
    const existing = await this.repo.findArticle(actor.tenantId, id);
    if (!existing) throw new ArticleNotFoundError();
    // Cannot publish without a primary-language (`en`) translation (FR-001).
    if (!(await this.repo.hasPrimaryTranslation(actor.tenantId, id))) {
      throw new ArticleNotPublishableError();
    }
    const now = this.clock.now();
    const publishedAt = existing.publishedAt ?? now;
    const updated = await this.repo.setStatus(actor.tenantId, id, 'published', publishedAt, now);
    await this.audit.record({
      action: 'support.article.published',
      actorId: actor.accountId,
      tenantId: actor.tenantId,
      resource: 'help_article',
      resourceId: id,
      metadata: { primaryLocale: PRIMARY_LOCALE },
      occurredAt: now,
    });
    return updated;
  }

  async unpublish(actor: Principal, id: string): Promise<ArticleAdminView> {
    this.assertStaff(actor);
    const existing = await this.repo.findArticle(actor.tenantId, id);
    if (!existing) throw new ArticleNotFoundError();
    const now = this.clock.now();
    const updated = await this.repo.setStatus(
      actor.tenantId,
      id,
      'draft',
      existing.publishedAt,
      now,
    );
    await this.audit.record({
      action: 'support.article.unpublished',
      actorId: actor.accountId,
      tenantId: actor.tenantId,
      resource: 'help_article',
      resourceId: id,
      occurredAt: now,
    });
    return updated;
  }

  private assertStaff(actor: Principal): void {
    if (!this.policy.canStaff(actor, actor.tenantId)) throw new SupportStaffForbiddenError();
  }
}
