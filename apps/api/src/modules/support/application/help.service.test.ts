import type { AuditRecord, AuditRecordPort } from '@repo/shared-kernel';
import { beforeEach, describe, expect, it } from 'vitest';

import type { Principal } from '../../auth/application/policy.service';
import {
  ArticleNotFoundError,
  ArticleNotPublishableError,
  SupportStaffForbiddenError,
} from '../domain/errors';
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
import { HelpService } from './help.service';
import { SupportPolicy } from './support.policy';

const ids = {
  uuid: (() => {
    let n = 0;
    return () => `a-${++n}`;
  })(),
};
const clock = { now: () => new Date('2026-06-20T10:00:00Z') };
const auditCalls: AuditRecord[] = [];
const audit: AuditRecordPort = { record: async (r) => void auditCalls.push(r) };

class FakeHelpRepo implements HelpArticleRepository {
  articles = new Map<string, ArticleAdminView>();
  primary = new Set<string>();
  published: HelpArticleView[] = [];
  lastSearch?: HelpSearchQuery;

  async search(query: HelpSearchQuery): Promise<{ items: HelpSearchResult[]; total: number }> {
    this.lastSearch = query;
    return { items: [], total: 0 };
  }
  async readPublished(_t: string, idOrSlug: string): Promise<HelpArticleView | null> {
    return this.published.find((a) => a.id === idOrSlug || a.slug === idOrSlug) ?? null;
  }
  async listCategories(): Promise<HelpCategoryRow[]> {
    return [];
  }
  async listFaqs(): Promise<FaqView[]> {
    return [];
  }
  async upsertArticle(input: UpsertArticleInput): Promise<ArticleAdminView> {
    const view: ArticleAdminView = {
      id: input.id,
      tenantId: input.tenantId,
      categoryId: input.categoryId,
      slug: input.slug,
      status: this.articles.get(input.id)?.status ?? 'draft',
      sortOrder: input.sortOrder,
      publishedAt: this.articles.get(input.id)?.publishedAt ?? null,
    };
    this.articles.set(input.id, view);
    if (input.translations.some((t) => t.locale === 'en')) this.primary.add(input.id);
    return view;
  }
  async findArticle(_t: string, id: string): Promise<ArticleAdminView | null> {
    return this.articles.get(id) ?? null;
  }
  async hasPrimaryTranslation(_t: string, id: string): Promise<boolean> {
    return this.primary.has(id);
  }
  async setStatus(
    _t: string,
    id: string,
    status: 'draft' | 'published',
    publishedAt: Date | null,
  ): Promise<ArticleAdminView> {
    const cur = this.articles.get(id)!;
    const updated = { ...cur, status, publishedAt };
    this.articles.set(id, updated);
    return updated;
  }
}

const reader: Principal = { accountId: 'u-1', tenantId: 'tenant-a', role: 'learner' };
const admin: Principal = { accountId: 'a-1', tenantId: 'tenant-a', role: 'org_admin' };

let repo: FakeHelpRepo;
let svc: HelpService;
beforeEach(() => {
  repo = new FakeHelpRepo();
  auditCalls.length = 0;
  svc = new HelpService(repo, new SupportPolicy(), ids, clock, audit);
});

describe('HelpService reader', () => {
  it('search scopes to the actor tenant + resolved locale (en fallback for unknown)', async () => {
    await svc.search(reader, { term: 'reset', locale: 'fr' });
    expect(repo.lastSearch?.tenantId).toBe('tenant-a');
    expect(repo.lastSearch?.locale).toBe('en');
  });

  it('search resolves hi when requested', async () => {
    await svc.search(reader, { term: 'reset', locale: 'hi' });
    expect(repo.lastSearch?.locale).toBe('hi');
  });

  it('readArticle returns a published article and 404s an absent/unpublished one', async () => {
    repo.published.push({
      id: 'art-1',
      slug: 'a',
      categoryId: 'c',
      title: 'T',
      body: 'B',
      locale: 'en',
    });
    expect((await svc.readArticle(reader, 'art-1')).id).toBe('art-1');
    await expect(svc.readArticle(reader, 'missing')).rejects.toBeInstanceOf(ArticleNotFoundError);
  });
});

describe('HelpService staff authoring', () => {
  it('non-staff cannot author or publish', async () => {
    await expect(
      svc.authorArticle(reader, { categoryId: 'c', slug: 's', translations: [] }),
    ).rejects.toBeInstanceOf(SupportStaffForbiddenError);
  });

  it('publish without an en translation is rejected (409)', async () => {
    const created = await svc.authorArticle(admin, {
      categoryId: 'c',
      slug: 's',
      translations: [{ locale: 'hi', title: 'T', body: 'B' }],
    });
    await expect(svc.publish(admin, created.id)).rejects.toBeInstanceOf(ArticleNotPublishableError);
  });

  it('publish with an en translation flips status + writes an audit record', async () => {
    const created = await svc.authorArticle(admin, {
      categoryId: 'c',
      slug: 's',
      translations: [{ locale: 'en', title: 'T', body: 'B' }],
    });
    const pub = await svc.publish(admin, created.id);
    expect(pub.status).toBe('published');
    expect(pub.publishedAt).not.toBeNull();
    expect(auditCalls.map((a) => a.action)).toContain('support.article.published');
  });

  it('unpublish flips back to draft + audits', async () => {
    const created = await svc.authorArticle(admin, {
      categoryId: 'c',
      slug: 's',
      translations: [{ locale: 'en', title: 'T', body: 'B' }],
    });
    await svc.publish(admin, created.id);
    const un = await svc.unpublish(admin, created.id);
    expect(un.status).toBe('draft');
    expect(auditCalls.map((a) => a.action)).toContain('support.article.unpublished');
  });
});
