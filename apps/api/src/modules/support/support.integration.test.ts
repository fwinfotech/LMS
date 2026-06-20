import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecord, AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { Principal } from '../auth/application/policy.service';
import { FeedbackService } from './application/feedback.service';
import { HelpService } from './application/help.service';
import { OnboardingService } from './application/onboarding.service';
import { SupportPolicy } from './application/support.policy';
import { TicketsService } from './application/tickets.service';
import {
  ArticleNotFoundError,
  ArticleNotPublishableError,
  ChecklistNotCompleteError,
  InvalidTicketTransitionError,
  SupportStaffForbiddenError,
  TicketForbiddenError,
} from './domain/errors';
import type {
  OnboardingSignalsPort,
  SupportNotifierPort,
  TicketNotification,
} from './domain/ports';
import { PrismaFeedbackRepository } from './infrastructure/prisma-feedback.repository';
import { PrismaHelpArticleRepository } from './infrastructure/prisma-help-article.repository';
import { PrismaOnboardingStateRepository } from './infrastructure/prisma-onboarding-state.repository';
import { PrismaTicketRepository } from './infrastructure/prisma-ticket.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ids = { uuid: () => randomUUID() };
const clock = { now: () => new Date() };
const auditCalls: AuditRecord[] = [];
const audit: AuditRecordPort = { record: async (r) => void auditCalls.push(r) };

class CapturingNotifier implements SupportNotifierPort {
  calls: TicketNotification[] = [];
  async notifyTicketUpdate(n: TicketNotification): Promise<void> {
    this.calls.push(n);
  }
}

class FakeSignals implements OnboardingSignalsPort {
  state = new Map<string, { profile: boolean; enrollment: boolean; lesson: boolean }>();
  set(learnerId: string, v: { profile: boolean; enrollment: boolean; lesson: boolean }) {
    this.state.set(learnerId, v);
  }
  async hasProfile(_t: string, l: string) {
    return this.state.get(l)?.profile ?? false;
  }
  async hasEnrollment(_t: string, l: string) {
    return this.state.get(l)?.enrollment ?? false;
  }
  async hasStartedLesson(_t: string, l: string) {
    return this.state.get(l)?.lesson ?? false;
  }
}

const policy = new SupportPolicy();
const notifier = new CapturingNotifier();
const signals = new FakeSignals();

const help = new HelpService(new PrismaHelpArticleRepository(), policy, ids, clock, audit);
const tickets = new TicketsService(
  new PrismaTicketRepository(),
  policy,
  notifier,
  ids,
  clock,
  audit,
);
const onboarding = new OnboardingService(
  new PrismaOnboardingStateRepository(),
  signals,
  ids,
  clock,
);
const feedback = new FeedbackService(new PrismaFeedbackRepository(), policy, ids, clock);

const TENANT_A = randomUUID();
const TENANT_B = randomUUID();

const member = (tenantId: string, accountId = randomUUID()): Principal => ({
  accountId,
  tenantId,
  role: 'learner',
});
const staff = (tenantId: string, accountId = randomUUID()): Principal => ({
  accountId,
  tenantId,
  role: 'org_admin',
});

const db = () => createTestClient();

describe.skipIf(!hasTestDb)('054 support integration', () => {
  beforeEach(async () => {
    await resetDatabase(createTestClient());
    auditCalls.length = 0;
    notifier.calls = [];
    signals.state.clear();
  });

  afterAll(async () => {
    await createTestClient().$disconnect();
  });

  // ─────────────────────────── Help reads (T041/T051) ───────────────────────
  describe('help center', () => {
    const seedArticle = async (
      tenantId: string,
      slug: string,
      status: 'draft' | 'published',
      translations: Array<{ locale: string; title: string; body: string }>,
    ): Promise<string> => {
      const categoryId = randomUUID();
      await db().helpCategory.create({
        data: { id: categoryId, tenantId, slug: `cat-${slug}`, name: 'General' },
      });
      const articleId = randomUUID();
      await db().helpArticle.create({
        data: {
          id: articleId,
          tenantId,
          categoryId,
          slug,
          status,
          authorId: randomUUID(),
          ...(status === 'published' ? { publishedAt: new Date() } : {}),
        },
      });
      for (const t of translations) {
        await db().helpArticleTranslation.create({
          data: { tenantId, articleId, locale: t.locale, title: t.title, body: t.body },
        });
      }
      return articleId;
    };

    it('search returns only published matches in the tenant; empty state when none match', async () => {
      await seedArticle(TENANT_A, 'reset-password', 'published', [
        { locale: 'en', title: 'Reset your password', body: 'Click forgot password to reset.' },
      ]);
      await seedArticle(TENANT_A, 'draft-one', 'draft', [
        { locale: 'en', title: 'Reset secret draft', body: 'reset reset reset' },
      ]);
      const reader = member(TENANT_A);
      const hit = await help.search(reader, { term: 'reset' });
      expect(hit.items).toHaveLength(1);
      expect(hit.items[0]?.slug).toBe('reset-password');
      const miss = await help.search(reader, { term: 'nonexistent-term' });
      expect(miss.items).toEqual([]);
    });

    it('locale falls back to en when the requested locale is absent', async () => {
      await seedArticle(TENANT_A, 'only-en', 'published', [
        { locale: 'en', title: 'English title', body: 'English body' },
      ]);
      const view = await help.readArticle(member(TENANT_A), 'only-en', 'hi');
      expect(view.title).toBe('English title');
      expect(view.locale).toBe('en');
    });

    it('prefers the requested locale when present', async () => {
      await seedArticle(TENANT_A, 'bilingual', 'published', [
        { locale: 'en', title: 'English', body: 'en body' },
        { locale: 'hi', title: 'Hindi', body: 'hi body' },
      ]);
      const view = await help.readArticle(member(TENANT_A), 'bilingual', 'hi');
      expect(view.title).toBe('Hindi');
    });

    it('a draft / foreign-tenant article is not found for a reader', async () => {
      await seedArticle(TENANT_A, 'draft-art', 'draft', [{ locale: 'en', title: 'T', body: 'B' }]);
      await seedArticle(TENANT_B, 'b-art', 'published', [{ locale: 'en', title: 'T', body: 'B' }]);
      await expect(help.readArticle(member(TENANT_A), 'draft-art')).rejects.toBeInstanceOf(
        ArticleNotFoundError,
      );
      // tenant A reader cannot read tenant B's published article
      await expect(help.readArticle(member(TENANT_A), 'b-art')).rejects.toBeInstanceOf(
        ArticleNotFoundError,
      );
    });

    it('FAQ list returns only published entries with en fallback', async () => {
      await db().faqEntry.create({
        data: { tenantId: TENANT_A, locale: 'en', question: 'Q1', answer: 'A1', sortOrder: 1 },
      });
      await db().faqEntry.create({
        data: {
          tenantId: TENANT_A,
          locale: 'en',
          question: 'hidden',
          answer: 'x',
          sortOrder: 2,
          published: false,
        },
      });
      const faqs = await help.listFaqs(member(TENANT_A), 'hi');
      expect(faqs.map((f) => f.question)).toEqual(['Q1']);
    });

    it('staff author + publish flips visibility; publish without en is 409', async () => {
      const stf = staff(TENANT_A);
      const categoryId = randomUUID();
      await db().helpCategory.create({
        data: { id: categoryId, tenantId: TENANT_A, slug: 'c', name: 'C' },
      });
      const hiOnly = await help.authorArticle(stf, {
        categoryId,
        slug: 'hi-only',
        translations: [{ locale: 'hi', title: 'T', body: 'B' }],
      });
      await expect(help.publish(stf, hiOnly.id)).rejects.toBeInstanceOf(ArticleNotPublishableError);

      const enArticle = await help.authorArticle(stf, {
        categoryId,
        slug: 'en-art',
        translations: [{ locale: 'en', title: 'EN', body: 'B' }],
      });
      // invisible while draft
      await expect(help.readArticle(member(TENANT_A), 'en-art')).rejects.toBeInstanceOf(
        ArticleNotFoundError,
      );
      const published = await help.publish(stf, enArticle.id);
      expect(published.status).toBe('published');
      const view = await help.readArticle(member(TENANT_A), 'en-art');
      expect(view.title).toBe('EN');
      expect(auditCalls.map((a) => a.action)).toContain('support.article.published');

      // a non-staff member cannot author
      await expect(
        help.authorArticle(member(TENANT_A), { categoryId, slug: 'x', translations: [] }),
      ).rejects.toBeInstanceOf(SupportStaffForbiddenError);
    });
  });

  // ─────────────────────────── Ticket lifecycle (T043/T053) ──────────────────
  describe('ticket lifecycle', () => {
    it('open → assign → reply → status with chronological thread, notify + audit + outbox', async () => {
      const requester = member(TENANT_A);
      const agent = staff(TENANT_A);
      const opened = await tickets.open(requester, {
        subject: 'Cannot log in',
        description: 'It says invalid password',
        category: 'account',
      });
      expect(opened.status).toBe('new');

      // requester sees it in their own list
      const mine = await tickets.listMine(requester, {});
      expect(mine.items.map((t) => t.id)).toContain(opened.id);

      // staff assigns
      await tickets.assign(agent, opened.id, agent.accountId);
      // staff moves new -> open, replies, then resolves
      await tickets.changeStatus(agent, opened.id, 'open');
      await tickets.reply(agent, opened.id, 'Try resetting via the email link');
      await tickets.reply(requester, opened.id, 'That worked, thanks');
      await tickets.changeStatus(agent, opened.id, 'resolved');

      const thread = await tickets.readThread(requester, opened.id);
      expect(thread.ticket.status).toBe('resolved');
      expect(thread.replies.map((r) => r.authorRole)).toEqual(['staff', 'requester']);
      // chronological ascending
      const times = thread.replies.map((r) => r.createdAt.getTime());
      expect(times).toEqual([...times].sort((a, b) => a - b));

      // notifications fired for each staff action (assign, status open, reply, status resolved)
      expect(notifier.calls.map((c) => c.changeKind)).toEqual([
        'assigned',
        'status',
        'reply',
        'status',
      ]);
      // every notification targets the requester, ids-only (no body)
      for (const c of notifier.calls) {
        expect(c.recipientId).toBe(requester.accountId);
        expect(c).not.toHaveProperty('body');
      }
      // one TicketUpdated outbox event per staff action (assign, status, reply, status = 4)
      const events = await db().outboxEvent.findMany({
        where: { tenantId: TENANT_A, eventType: 'TicketUpdated' },
      });
      expect(events).toHaveLength(4);
      // audit written for each staff action
      const actions = auditCalls.map((a) => a.action);
      expect(actions).toContain('support.ticket.assigned');
      expect(actions).toContain('support.ticket.replied');
      expect(actions).toContain('support.ticket.status_changed');
    });

    it('a requester reply on a resolved ticket re-opens it', async () => {
      const requester = member(TENANT_A);
      const agent = staff(TENANT_A);
      const t = await tickets.open(requester, {
        subject: 's',
        description: 'd',
        category: 'other',
      });
      await tickets.changeStatus(agent, t.id, 'open');
      await tickets.changeStatus(agent, t.id, 'resolved');
      await tickets.reply(requester, t.id, 'still broken');
      const thread = await tickets.readThread(requester, t.id);
      expect(thread.ticket.status).toBe('open');
    });

    it('an invalid status transition raises 409 and leaves the ticket unchanged', async () => {
      const requester = member(TENANT_A);
      const agent = staff(TENANT_A);
      const t = await tickets.open(requester, {
        subject: 's',
        description: 'd',
        category: 'other',
      });
      await tickets.changeStatus(agent, t.id, 'open');
      await tickets.changeStatus(agent, t.id, 'resolved');
      await tickets.changeStatus(agent, t.id, 'closed');
      // closed -> resolved is not allowed
      await expect(tickets.changeStatus(agent, t.id, 'resolved')).rejects.toBeInstanceOf(
        InvalidTicketTransitionError,
      );
      const thread = await tickets.readThread(requester, t.id);
      expect(thread.ticket.status).toBe('closed');
    });

    it('a member cannot read or reply to another member’s ticket (403)', async () => {
      const requester = member(TENANT_A);
      const intruder = member(TENANT_A);
      const t = await tickets.open(requester, {
        subject: 's',
        description: 'd',
        category: 'other',
      });
      await expect(tickets.readThread(intruder, t.id)).rejects.toBeInstanceOf(TicketForbiddenError);
      await expect(tickets.reply(intruder, t.id, 'sneaky')).rejects.toBeInstanceOf(
        TicketForbiddenError,
      );
    });

    it('the staff queue lists org tickets, filters, and is tenant-scoped', async () => {
      const reqA = member(TENANT_A);
      const reqB = member(TENANT_B);
      const agentA = staff(TENANT_A);
      await tickets.open(reqA, { subject: 'a1', description: 'd', category: 'billing' });
      await tickets.open(reqA, { subject: 'a2', description: 'd', category: 'technical' });
      await tickets.open(reqB, { subject: 'b1', description: 'd', category: 'billing' });

      const queue = await tickets.listQueue(agentA, {});
      expect(queue.total).toBe(2); // only tenant A
      const billing = await tickets.listQueue(agentA, { category: 'billing' });
      expect(billing.items.map((r) => r.subject)).toEqual(['a1']);

      // a non-staff member is refused the queue
      await expect(tickets.listQueue(reqA, {})).rejects.toBeInstanceOf(SupportStaffForbiddenError);
    });
  });

  // ─────────────────────────── Onboarding + feedback (T045/T055) ─────────────
  describe('onboarding', () => {
    it('checklist derives done-state from signals and dismiss is gated on complete', async () => {
      const learner = member(TENANT_A);
      signals.set(learner.accountId, { profile: true, enrollment: false, lesson: false });
      let checklist = await onboarding.getChecklist(learner);
      expect(checklist.complete).toBe(false);
      await expect(onboarding.dismiss(learner)).rejects.toBeInstanceOf(ChecklistNotCompleteError);

      signals.set(learner.accountId, { profile: true, enrollment: true, lesson: true });
      checklist = await onboarding.getChecklist(learner);
      expect(checklist.complete).toBe(true);
      await onboarding.dismiss(learner);

      // dismissal persisted once per (tenant, learner); idempotent
      const after = await onboarding.getChecklist(learner);
      expect(after.dismissed).toBe(true);
      await onboarding.dismiss(learner); // no throw
      const rows = await db().onboardingState.count({
        where: { tenantId: TENANT_A, learnerId: learner.accountId },
      });
      expect(rows).toBe(1);
    });
  });

  describe('feedback', () => {
    it('submit records a fire-and-forget item; staff list is tenant-scoped + never in the queue', async () => {
      const learnerA = member(TENANT_A);
      const learnerB = member(TENANT_B);
      const agentA = staff(TENANT_A);
      await feedback.submit(learnerA, 'suggestion', 'add dark mode');
      await feedback.submit(learnerA, 'complaint', 'too slow');
      await feedback.submit(learnerB, 'praise', 'great');

      const listA = await feedback.list(agentA, {});
      expect(listA.total).toBe(2); // tenant A only
      const complaints = await feedback.list(agentA, { kind: 'complaint' });
      expect(complaints.items.map((i) => i.message)).toEqual(['too slow']);

      // non-staff cannot list
      await expect(feedback.list(learnerA, {})).rejects.toBeInstanceOf(SupportStaffForbiddenError);

      // feedback never appears among tickets
      const queue = await tickets.listQueue(agentA, {});
      expect(queue.total).toBe(0);
    });
  });
});
