import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type {
  ArticleAdminView,
  FaqView,
  HelpArticleRepository,
  HelpArticleView,
  HelpCategoryRow,
  HelpSearchQuery,
  HelpSearchResult,
  UpsertArticleInput,
} from '../domain/ports';
import { type Locale, PRIMARY_LOCALE } from '../domain/value-objects';

const db = () => getClient('primary');

const snippet = (body: string): string => (body.length > 160 ? `${body.slice(0, 157)}...` : body);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Help-center reads/writes (054). Reader queries are ALWAYS scoped to the tenant + `status=published`
 * + `deletedAt IS NULL` (INV READER-SEES-ONLY-PUBLISHED) and resolve the translation for the reader's
 * locale with `en` fallback (FR-003). Keyword search is a tenant-scoped `ILIKE` over the translation
 * title/body at launch (full-text/`tsvector` deferred, D3). Staff authoring is an article + translations
 * upsert; publish/unpublish flips `status`/`publishedAt`.
 */
@Injectable()
export class PrismaHelpArticleRepository implements HelpArticleRepository {
  async search(query: HelpSearchQuery): Promise<{ items: HelpSearchResult[]; total: number }> {
    const skip = (query.page - 1) * query.limit;
    // Published, non-deleted articles in the tenant whose chosen-locale translation matches the term.
    // Locale fallback: prefer the requested locale, else `en`. We fetch candidate translations in the
    // requested locale OR `en`, then collapse to one row per article (preferring the requested locale).
    const locales: Locale[] =
      query.locale === PRIMARY_LOCALE ? [PRIMARY_LOCALE] : [query.locale, PRIMARY_LOCALE];

    const articleWhere = {
      tenantId: query.tenantId,
      status: 'published' as const,
      deletedAt: null,
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
    };

    const articles = await db().helpArticle.findMany({
      where: articleWhere,
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    if (articles.length === 0) return { items: [], total: 0 };

    const articleIds = articles.map((a) => a.id);
    const term = query.term?.trim();
    const translations = await db().helpArticleTranslation.findMany({
      where: {
        tenantId: query.tenantId,
        articleId: { in: articleIds },
        locale: { in: locales },
        ...(term
          ? {
              OR: [
                { title: { contains: term, mode: 'insensitive' as const } },
                { body: { contains: term, mode: 'insensitive' as const } },
              ],
            }
          : {}),
      },
    });

    // Collapse to one hit per article, preferring the requested locale over the fallback.
    const byArticle = new Map<string, HelpSearchResult>();
    const order = new Map(articleIds.map((id, i) => [id, i]));
    for (const t of translations) {
      const existing = byArticle.get(t.articleId);
      const isPreferred = t.locale === query.locale;
      if (existing && !(isPreferred && existing.locale !== query.locale)) continue;
      const article = articles.find((a) => a.id === t.articleId)!;
      byArticle.set(t.articleId, {
        articleId: t.articleId,
        slug: article.slug,
        categoryId: article.categoryId,
        title: t.title,
        snippet: snippet(t.body),
        locale: t.locale as Locale,
      });
    }
    const all = [...byArticle.values()].sort(
      (a, b) => (order.get(a.articleId) ?? 0) - (order.get(b.articleId) ?? 0),
    );
    return { items: all.slice(skip, skip + query.limit), total: all.length };
  }

  async readPublished(
    tenantId: string,
    idOrSlug: string,
    locale: Locale,
  ): Promise<HelpArticleView | null> {
    // `id` is a UUID column — only match it when the input is a valid UUID, else match by slug only
    // (a non-UUID compared against a uuid column raises a Postgres type error).
    const idOr = UUID_RE.test(idOrSlug)
      ? [{ id: idOrSlug }, { slug: idOrSlug }]
      : [{ slug: idOrSlug }];
    const article = await db().helpArticle.findFirst({
      where: {
        tenantId,
        status: 'published',
        deletedAt: null,
        OR: idOr,
      },
    });
    if (!article) return null;
    const translations = await db().helpArticleTranslation.findMany({
      where: { tenantId, articleId: article.id, locale: { in: [locale, PRIMARY_LOCALE] } },
    });
    const chosen =
      translations.find((t) => t.locale === locale) ??
      translations.find((t) => t.locale === PRIMARY_LOCALE);
    if (!chosen) return null;
    return {
      id: article.id,
      slug: article.slug,
      categoryId: article.categoryId,
      title: chosen.title,
      body: chosen.body,
      locale: chosen.locale as Locale,
    };
  }

  async listCategories(tenantId: string): Promise<HelpCategoryRow[]> {
    const rows = await db().helpCategory.findMany({
      where: { tenantId, deletedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    return rows.map((c) => ({ id: c.id, slug: c.slug, name: c.name, sortOrder: c.sortOrder }));
  }

  async listFaqs(tenantId: string, locale: Locale): Promise<FaqView[]> {
    const rows = await db().faqEntry.findMany({
      where: {
        tenantId,
        deletedAt: null,
        published: true,
        locale: { in: [locale, PRIMARY_LOCALE] },
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    // Prefer the requested locale; only fall back to `en` for FAQs that have no requested-locale row.
    const hasRequested = new Set(rows.filter((r) => r.locale === locale).map((r) => r.sortOrder));
    const chosen = rows.filter(
      (r) => r.locale === locale || (r.locale === PRIMARY_LOCALE && !hasRequested.has(r.sortOrder)),
    );
    return chosen.map((f) => ({
      id: f.id,
      question: f.question,
      answer: f.answer,
      sortOrder: f.sortOrder,
    }));
  }

  async upsertArticle(input: UpsertArticleInput): Promise<ArticleAdminView> {
    return db().$transaction(async (tx) => {
      const article = await tx.helpArticle.upsert({
        where: { id: input.id },
        create: {
          id: input.id,
          tenantId: input.tenantId,
          categoryId: input.categoryId,
          slug: input.slug,
          sortOrder: input.sortOrder,
          authorId: input.authorId,
        },
        update: {
          categoryId: input.categoryId,
          slug: input.slug,
          sortOrder: input.sortOrder,
          updatedAt: input.now,
        },
      });
      for (const t of input.translations) {
        await tx.helpArticleTranslation.upsert({
          where: { articleId_locale: { articleId: article.id, locale: t.locale } },
          create: {
            tenantId: input.tenantId,
            articleId: article.id,
            locale: t.locale,
            title: t.title,
            body: t.body,
          },
          update: { title: t.title, body: t.body, updatedAt: input.now },
        });
      }
      return {
        id: article.id,
        tenantId: article.tenantId,
        categoryId: article.categoryId,
        slug: article.slug,
        status: article.status as 'draft' | 'published',
        sortOrder: article.sortOrder,
        publishedAt: article.publishedAt,
      };
    });
  }

  async findArticle(tenantId: string, id: string): Promise<ArticleAdminView | null> {
    const a = await db().helpArticle.findFirst({ where: { id, tenantId, deletedAt: null } });
    if (!a) return null;
    return {
      id: a.id,
      tenantId: a.tenantId,
      categoryId: a.categoryId,
      slug: a.slug,
      status: a.status as 'draft' | 'published',
      sortOrder: a.sortOrder,
      publishedAt: a.publishedAt,
    };
  }

  async hasPrimaryTranslation(tenantId: string, id: string): Promise<boolean> {
    const t = await db().helpArticleTranslation.findFirst({
      where: { tenantId, articleId: id, locale: PRIMARY_LOCALE },
    });
    return t !== null;
  }

  async setStatus(
    tenantId: string,
    id: string,
    status: 'draft' | 'published',
    publishedAt: Date | null,
    now: Date,
  ): Promise<ArticleAdminView> {
    await db().helpArticle.updateMany({
      where: { id, tenantId },
      data: { status, publishedAt, updatedAt: now },
    });
    const updated = await this.findArticle(tenantId, id);
    return updated!;
  }
}
