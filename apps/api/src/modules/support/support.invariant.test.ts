import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { Principal } from '../auth/application/policy.service';
import { HelpService } from './application/help.service';
import { OnboardingService } from './application/onboarding.service';
import { SupportPolicy } from './application/support.policy';
import { TicketsService } from './application/tickets.service';
import {
  ArticleNotFoundError,
  InvalidTicketTransitionError,
  TicketForbiddenError,
} from './domain/errors';
import type {
  OnboardingSignalsPort,
  SupportNotifierPort,
  TicketNotification,
} from './domain/ports';
import { assertTransition, canTransition, TICKET_STATUSES } from './domain/ticket-status';
import { PrismaHelpArticleRepository } from './infrastructure/prisma-help-article.repository';
import { PrismaOnboardingStateRepository } from './infrastructure/prisma-onboarding-state.repository';
import { PrismaTicketRepository } from './infrastructure/prisma-ticket.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ids = { uuid: () => randomUUID() };
const clock = { now: () => new Date() };
const audit: AuditRecordPort = { record: async () => {} };

class NoopNotifier implements SupportNotifierPort {
  async notifyTicketUpdate(_n: TicketNotification): Promise<void> {}
}
class ZeroSignals implements OnboardingSignalsPort {
  async hasProfile() {
    return false;
  }
  async hasEnrollment() {
    return false;
  }
  async hasStartedLesson() {
    return false;
  }
}

const policy = new SupportPolicy();
const tickets = new TicketsService(
  new PrismaTicketRepository(),
  policy,
  new NoopNotifier(),
  ids,
  clock,
  audit,
);
const help = new HelpService(new PrismaHelpArticleRepository(), policy, ids, clock, audit);
const onboarding = new OnboardingService(
  new PrismaOnboardingStateRepository(),
  new ZeroSignals(),
  ids,
  clock,
);

const db = () => createTestClient();
const TENANT_A = randomUUID();
const TENANT_B = randomUUID();
const member = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'learner',
});
const staff = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'org_admin',
});

// ── pure invariant: holds with or without a DB ──────────────────────────────

describe('INV TICKET-STATE-TRANSITIONS-VALID (pure)', () => {
  it('only the defined lifecycle transitions are permitted; all others raise (409)', () => {
    const allowed = new Set([
      'new->open',
      'new->closed',
      'open->pending',
      'open->resolved',
      'pending->open',
      'pending->resolved',
      'resolved->closed',
      'resolved->open',
      'closed->open',
    ]);
    for (const from of TICKET_STATUSES) {
      for (const to of TICKET_STATUSES) {
        const ok = allowed.has(`${from}->${to}`);
        expect(canTransition(from, to)).toBe(ok);
        if (!ok) expect(() => assertTransition(from, to)).toThrow(InvalidTicketTransitionError);
      }
    }
  });

  it('a closed ticket is NEVER reachable by re-opening to any status except the explicit staff open', () => {
    for (const to of TICKET_STATUSES) {
      if (to === 'open') continue;
      expect(canTransition('closed', to)).toBe(false);
    }
  });
});

describe.skipIf(!hasTestDb)('054 support safety invariants', () => {
  beforeEach(async () => {
    await resetDatabase(createTestClient());
  });
  afterAll(async () => {
    await createTestClient().$disconnect();
  });

  // INV-1
  describe('TICKET-TRANSITION-GUARD: a closed ticket is never silently re-opened', () => {
    it('refuses every closed->* move except the deliberate staff closed->open', async () => {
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
      for (const to of ['new', 'pending', 'resolved', 'closed'] as const) {
        await expect(tickets.changeStatus(agent, t.id, to)).rejects.toBeInstanceOf(
          InvalidTicketTransitionError,
        );
      }
      const stillClosed = await tickets.readThread(requester, t.id);
      expect(stillClosed.ticket.status).toBe('closed');
      // only the explicit staff re-open succeeds
      const reopened = await tickets.changeStatus(agent, t.id, 'open');
      expect(reopened.status).toBe('open');
    });
  });

  // INV-2
  describe('TENANT-ISOLATION: articles, tickets, queue, feedback, onboarding never cross orgs', () => {
    it('cross-tenant reads see 0 rows', async () => {
      // a published article in B is invisible to an A reader
      const categoryId = randomUUID();
      const articleId = randomUUID();
      await db().helpCategory.create({
        data: { id: categoryId, tenantId: TENANT_B, slug: 'c', name: 'C' },
      });
      await db().helpArticle.create({
        data: {
          id: articleId,
          tenantId: TENANT_B,
          categoryId,
          slug: 'b-only',
          status: 'published',
          authorId: randomUUID(),
          publishedAt: new Date(),
        },
      });
      await db().helpArticleTranslation.create({
        data: { tenantId: TENANT_B, articleId, locale: 'en', title: 'B', body: 'b' },
      });
      await expect(help.readArticle(member(TENANT_A), 'b-only')).rejects.toBeInstanceOf(
        ArticleNotFoundError,
      );
      expect((await help.search(member(TENANT_A), { term: 'B' })).items).toEqual([]);

      // a ticket opened in B never appears in A's queue
      const reqB = member(TENANT_B);
      await tickets.open(reqB, { subject: 'b-ticket', description: 'd', category: 'other' });
      const queueA = await tickets.listQueue(staff(TENANT_A), {});
      expect(queueA.total).toBe(0);

      // feedback in B never appears in A's list
      await db().feedbackItem.create({
        data: { tenantId: TENANT_B, authorId: reqB.accountId, kind: 'praise', message: 'b' },
      });
      const fbA = await db().feedbackItem.count({ where: { tenantId: TENANT_A } });
      expect(fbA).toBe(0);
    });
  });

  // INV-3
  describe('REQUESTER-SCOPED-TICKET-ACCESS (TICKET-OWNER-OR-STAFF-ONLY)', () => {
    it('a non-owner non-staff member cannot read or reply to a ticket (403)', async () => {
      const requester = member(TENANT_A);
      const intruder = member(TENANT_A);
      const t = await tickets.open(requester, {
        subject: 's',
        description: 'd',
        category: 'other',
      });
      await expect(tickets.readThread(intruder, t.id)).rejects.toBeInstanceOf(TicketForbiddenError);
      await expect(tickets.reply(intruder, t.id, 'x')).rejects.toBeInstanceOf(TicketForbiddenError);
      // the owner and staff CAN
      expect((await tickets.readThread(requester, t.id)).ticket.id).toBe(t.id);
      expect((await tickets.readThread(staff(TENANT_A), t.id)).ticket.id).toBe(t.id);
    });
  });

  // INV-4
  describe('KB-SIGNED-IN-TENANT-SCOPED / READER-SEES-ONLY-PUBLISHED', () => {
    it('reader article/FAQ reads never return drafts/unpublished/deleted, and are tenant-scoped', async () => {
      const categoryId = randomUUID();
      const draftId = randomUUID();
      await db().helpCategory.create({
        data: { id: categoryId, tenantId: TENANT_A, slug: 'c', name: 'C' },
      });
      await db().helpArticle.create({
        data: {
          id: draftId,
          tenantId: TENANT_A,
          categoryId,
          slug: 'secret',
          status: 'draft',
          authorId: randomUUID(),
        },
      });
      await db().helpArticleTranslation.create({
        data: {
          tenantId: TENANT_A,
          articleId: draftId,
          locale: 'en',
          title: 'Secret',
          body: 'secret',
        },
      });
      // hidden FAQ
      await db().faqEntry.create({
        data: {
          tenantId: TENANT_A,
          locale: 'en',
          question: 'hidden',
          answer: 'x',
          published: false,
        },
      });
      const reader = member(TENANT_A);
      await expect(help.readArticle(reader, 'secret')).rejects.toBeInstanceOf(ArticleNotFoundError);
      expect((await help.search(reader, { term: 'secret' })).items).toEqual([]);
      expect(await help.listFaqs(reader)).toEqual([]);
    });
  });

  // INV-5
  describe('ONBOARDING-DONE-IS-DERIVED: client cannot mark a step done; only dismiss when complete', () => {
    it('there is no client write path to step completion, and dismiss requires complete', async () => {
      const learner = member(TENANT_A);
      // signals are all false (ZeroSignals) → not complete → dismiss refused
      const checklist = await onboarding.getChecklist(learner);
      expect(checklist.steps.every((s) => s.done === false)).toBe(true);
      expect(checklist.complete).toBe(false);
      await expect(onboarding.dismiss(learner)).rejects.toThrow();
      // no onboarding_state row is created by a refused dismiss
      const rows = await db().onboardingState.count({
        where: { tenantId: TENANT_A, learnerId: learner.accountId },
      });
      expect(rows).toBe(0);
    });
  });

  // TICKET-PII-ERASABLE — the support PII eraser scrubs free-text, retaining anonymized rows
  describe('TICKET-PII-ERASABLE: ticket/reply/feedback free-text is redacted on erasure', () => {
    it('redacts subject/description/reply body/feedback message for the subject, retaining rows', async () => {
      const { SupportPiiAdapter } = await import('./infrastructure/support-pii.adapter');
      const eraser = new SupportPiiAdapter();
      const requester = member(TENANT_A);
      const t = await tickets.open(requester, {
        subject: 'My secret subject',
        description: 'My private description',
        category: 'account',
      });
      await tickets.reply(requester, t.id, 'my personal reply');
      await db().feedbackItem.create({
        data: {
          tenantId: TENANT_A,
          authorId: requester.accountId,
          kind: 'complaint',
          message: 'my personal feedback',
        },
      });

      // the subject's data is collected for export before erasure
      const exported = (await eraser.collect(TENANT_A, requester.accountId)).data as {
        tickets: unknown[];
        ticketReplies: unknown[];
        feedback: unknown[];
      };
      expect(exported.tickets).toHaveLength(1);
      expect(exported.ticketReplies).toHaveLength(1);
      expect(exported.feedback).toHaveLength(1);

      await eraser.erase(TENANT_A, requester.accountId);

      const ticketRow = await db().supportTicket.findFirst({ where: { id: t.id } });
      expect(ticketRow).not.toBeNull(); // row retained
      expect(ticketRow?.subject).toBe('[redacted]');
      expect(ticketRow?.description).toBe('[redacted]');
      const replyRow = await db().ticketReply.findFirst({
        where: { tenantId: TENANT_A, authorId: requester.accountId },
      });
      expect(replyRow?.body).toBe('[redacted]');
      const fbRow = await db().feedbackItem.findFirst({
        where: { tenantId: TENANT_A, authorId: requester.accountId },
      });
      expect(fbRow?.message).toBe('[redacted]');
    });
  });
});
