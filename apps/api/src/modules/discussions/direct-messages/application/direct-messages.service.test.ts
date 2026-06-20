import { randomUUID } from 'node:crypto';

import type { AuditRecordPort } from '@repo/shared-kernel';
import { ForbiddenError } from '@repo/shared-kernel';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Principal } from '../../../auth/application/policy.service';
import { DiscussionSettingsService } from '../../application/discussion-settings.service';
import { DmContactabilityPolicy } from '../../application/dm-contactability.policy';
import { DmNotPermittedError } from '../../domain/errors';
import type { ConversationRepository } from '../../domain/ports';
import type { DmScope } from '../../domain/value-objects';
import { DirectMessagesService } from './direct-messages.service';

const ids = { uuid: () => randomUUID() };
const now = new Date('2026-06-20T10:00:00Z');
const clock = { now: () => now };
const audit: AuditRecordPort = { record: vi.fn(async () => {}) };

const actor = (over: Partial<Principal> = {}): Principal => ({
  accountId: 'A',
  tenantId: 't',
  role: 'learner',
  ...over,
});

const settings = (scope: DmScope = 'share_course') =>
  new DiscussionSettingsService({
    findByTenant: async () => ({ maxReplyDepth: 3, dmScope: scope, editWindowMinutes: 15 }),
  });

// share_course permits only the A↔B pair.
const contactability = new DmContactabilityPolicy({
  canMessage: async (_t, a, b, scope: DmScope) =>
    scope === 'org' ? true : new Set(['A:B']).has([a, b].sort().join(':')),
});

const makeRepo = (over: Partial<ConversationRepository> = {}): ConversationRepository => ({
  findById: async () => null,
  participantIds: async () => [],
  send: vi.fn(async (i) => ({ conversationId: i.conversationId, messageId: i.messageId })),
  listInbox: async () => [],
  listMessages: async () => [],
  markRead: vi.fn(async () => {}),
  unreadCount: async () => 0,
  findMessage: async () => null,
  markMessageEdited: async () => {},
  markMessageRemoved: async () => {},
  ...over,
});

describe('049 DirectMessagesService (INV-5/6 + idempotent read)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('a refused send creates NOTHING (fail-closed, INV-6) — repo.send is never called', async () => {
    const send = vi.fn(async () => ({ conversationId: 'c', messageId: 'm' }));
    const svc = new DirectMessagesService(
      makeRepo({ send }),
      contactability,
      settings(),
      ids,
      clock,
      audit,
    );
    await expect(svc.send(actor(), 'STRANGER', 'hi')).rejects.toBeInstanceOf(DmNotPermittedError);
    expect(send).not.toHaveBeenCalled();
  });

  it('a permitted send delegates to the repo (which continues the one conversation per pair)', async () => {
    let capturedKey: string | undefined;
    const send: ConversationRepository['send'] = async (i) => {
      capturedKey = i.participantKey;
      return { conversationId: i.conversationId, messageId: i.messageId };
    };
    const svc = new DirectMessagesService(
      makeRepo({ send }),
      contactability,
      settings(),
      ids,
      clock,
      audit,
    );
    const res = await svc.send(actor(), 'B', 'hi');
    expect(res.conversationId).toBeDefined();
    expect(res.messageId).toBeDefined();
    // the participantKey is order-independent so a re-send resolves to the same conversation row
    expect(capturedKey).toBe('A:B');
  });

  it('markRead is participant-gated and idempotent (delegates the advance to the repo)', async () => {
    const markRead = vi.fn(async () => {});
    const repo = makeRepo({
      findById: async () => ({
        id: 'c',
        tenantId: 't',
        participantKey: 'A:B',
        lastMessageAt: now,
        createdAt: now,
      }),
      participantIds: async () => ['A', 'B'],
      markRead,
    });
    const svc = new DirectMessagesService(repo, contactability, settings(), ids, clock, audit);
    await svc.markRead(actor(), 'c');
    await svc.markRead(actor(), 'c');
    expect(markRead).toHaveBeenCalledTimes(2); // repo advance is itself idempotent
  });

  it('a third party (non-participant, non-admin) cannot read a conversation (INV-5)', async () => {
    const repo = makeRepo({
      findById: async () => ({
        id: 'c',
        tenantId: 't',
        participantKey: 'A:B',
        lastMessageAt: now,
        createdAt: now,
      }),
      participantIds: async () => ['A', 'B'],
    });
    const svc = new DirectMessagesService(repo, contactability, settings(), ids, clock, audit);
    await expect(svc.listMessages(actor({ accountId: 'C' }), 'c')).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('an org-admin MAY read a conversation under policy (INV-5)', async () => {
    const repo = makeRepo({
      findById: async () => ({
        id: 'c',
        tenantId: 't',
        participantKey: 'A:B',
        lastMessageAt: now,
        createdAt: now,
      }),
      participantIds: async () => ['A', 'B'],
      listMessages: async () => [],
    });
    const svc = new DirectMessagesService(repo, contactability, settings(), ids, clock, audit);
    const page = await svc.listMessages(actor({ accountId: 'ADMIN', role: 'org_admin' }), 'c');
    expect(page.items).toEqual([]);
  });
});
