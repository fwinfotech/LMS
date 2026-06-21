/**
 * T084 — SC-006, FR-007/FR-015: a TemplateChatPolicyPort stub returning a
 * non-default config (HOST_AND_ASSISTANT announce + canned + compliance sets,
 * simulating a vertical template) seeds the room's initial announceMode on the
 * first chat action and GET /chat/staff surfaces the sets; with the default adapter
 * the safe HOST_ONLY + empty sets apply; a host's later explicit PUT /chat/policy
 * OVERRIDES the template default and is recorded — the seam is consumed with a safe
 * default and replaced, not rebuilt, when 011/012 land.
 */
import { Injectable } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  TEMPLATE_CHAT_POLICY_PORT,
  type TemplateChatPolicy,
  type TemplateChatPolicyPort,
} from '../src/chat/template-chat-policy.port.js';
import { getChatHistory, getStaffConfig, postRoomMessage, setChatPolicy } from './chat-helpers.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { connectedHost } from './media-helpers.js';

/** A vertical-template stub: assistant-announce + a canned set + a compliance prompt. */
@Injectable()
class VerticalTemplateChatPolicyAdapter implements TemplateChatPolicyPort {
  async defaultPolicyFor(meetingId: string): Promise<TemplateChatPolicy> {
    void meetingId;
    return {
      announceMode: 'HOST_AND_ASSISTANT',
      cannedMessages: [
        { id: 'c1', label: 'Welcome', body: 'Welcome to the session', scope: 'ROOM' },
      ],
      compliancePrompts: [
        {
          id: 'p1',
          label: 'Consent',
          body: 'Please confirm consent to proceed',
          scope: 'ANNOUNCEMENT',
        },
      ],
    };
  }
}

describe('Chat template seam — vertical default (T084, SC-006)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness(
      [],
      [{ provide: TEMPLATE_CHAT_POLICY_PORT, useClass: VerticalTemplateChatPolicyAdapter }],
    );
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('seeds the room announceMode from the template on the first chat action', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    // First chat action lazily creates the channel + policy seeded from the template.
    await postRoomMessage(h, hostToken, meeting.id, { body: 'first action' });
    const history = await getChatHistory(h, hostToken, meeting.id);
    const policy = history.body['policy'] as Record<string, unknown>;
    expect(policy['announceMode']).toBe('HOST_AND_ASSISTANT');
  });

  it('GET /chat/staff surfaces the template canned + compliance sets', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const staff = await getStaffConfig(h, hostToken, meeting.id);
    expect(staff.status).toBe(200);
    const canned = staff.body['cannedMessages'] as Record<string, unknown>[];
    const prompts = staff.body['compliancePrompts'] as Record<string, unknown>[];
    expect(canned.some((c) => c['body'] === 'Welcome to the session')).toBe(true);
    expect(prompts.some((p) => p['body'] === 'Please confirm consent to proceed')).toBe(true);
  });

  it("a host's explicit policy change OVERRIDES the template default and is recorded", async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    await postRoomMessage(h, hostToken, meeting.id, { body: 'seed policy' });

    const res = await setChatPolicy(h, hostToken, meeting.id, { announceMode: 'HOST_ONLY' });
    expect(res.status).toBe(200);
    expect(res.body['announceMode']).toBe('HOST_ONLY'); // override applied

    const changed = await findAuditEvents(h, { action: 'chat.policy_changed' });
    expect(changed.length).toBeGreaterThanOrEqual(1);
  });
});

describe('Chat template seam — safe default (T084)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness(); // the default DefaultChatPolicyAdapter
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('with the default adapter the room is HOST_ONLY + empty staff sets', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    await postRoomMessage(h, hostToken, meeting.id, { body: 'default seed' });
    const history = await getChatHistory(h, hostToken, meeting.id);
    expect((history.body['policy'] as Record<string, unknown>)['announceMode']).toBe('HOST_ONLY');
    const staff = await getStaffConfig(h, hostToken, meeting.id);
    expect(staff.body['cannedMessages']).toEqual([]);
    expect(staff.body['compliancePrompts']).toEqual([]);
  });
});
