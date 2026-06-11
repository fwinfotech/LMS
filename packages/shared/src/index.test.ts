import { describe, expect, it } from 'vitest';
import {
  CHAT_ACTIONS,
  correlationId,
  SCREEN_SHARE_ACTIONS,
  toUserId,
  z,
  type AuditEventInput,
  type ChatAction,
  type ScreenShareAction,
} from './index.js';

const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('correlationId', () => {
  it('returns an RFC 4122 v4 UUID', () => {
    expect(correlationId()).toMatch(UUID_V4_PATTERN);
  });

  it('returns a fresh id on every call', () => {
    const ids = new Set(Array.from({ length: 100 }, () => correlationId()));
    expect(ids.size).toBe(100);
  });
});

describe('branded ids', () => {
  it('preserves the underlying string value', () => {
    const id = toUserId('user-123');
    expect(id).toBe('user-123');
  });
});

describe('zod re-export', () => {
  it('exposes a working zod instance', () => {
    const schema = z.object({ name: z.string().min(1) });
    expect(schema.parse({ name: 'VideoMeet' })).toEqual({ name: 'VideoMeet' });
    expect(() => schema.parse({ name: '' })).toThrow();
  });
});

describe('SCREEN_SHARE_ACTIONS (feature 005, T010)', () => {
  it('contains exactly the 13 expected share action strings plus the 3 denials', () => {
    expect([...SCREEN_SHARE_ACTIONS]).toEqual([
      'screen_share.started',
      'screen_share.stopped',
      'screen_share.taken_over',
      'screen_share.requested',
      'screen_share.request_granted',
      'screen_share.request_denied',
      'screen_share.request_cancelled',
      'screen_share.permission_granted',
      'screen_share.permission_revoked',
      'screen_share.policy_changed',
      'screen_share.spotlight_changed',
      'screen_share.start_denied',
      'screen_share.spotlight_denied',
      'screen_share.permission_denied',
    ]);
    // Unique, no accidental duplicate.
    expect(new Set(SCREEN_SHARE_ACTIONS).size).toBe(SCREEN_SHARE_ACTIONS.length);
  });

  it('every action is assignable into the shared AuditEventInput.action union (compile-time guard)', () => {
    for (const action of SCREEN_SHARE_ACTIONS) {
      const a: ScreenShareAction = action;
      const event: AuditEventInput = {
        actorType: 'SYSTEM',
        action: a,
        correlationId: correlationId(),
      };
      expect(event.action).toBe(action);
    }
  });
});

describe('CHAT_ACTIONS (feature 006, T011)', () => {
  it('contains exactly the 11 expected chat action strings', () => {
    expect([...CHAT_ACTIONS]).toEqual([
      'chat.announcement',
      'chat.announce_denied',
      'chat.private_message',
      'chat.private_denied',
      'chat.policy_changed',
      'chat.pinned',
      'chat.unpinned',
      'chat.message_deleted',
      'chat.delete_denied',
      'chat.retention_deleted',
      'chat.exported',
    ]);
    expect(new Set(CHAT_ACTIONS).size).toBe(CHAT_ACTIONS.length);
  });

  it('does NOT contain chat.message (an ordinary room message is history, not audit — FR-027)', () => {
    expect([...CHAT_ACTIONS]).not.toContain('chat.message');
  });

  it('does NOT contain chat.export_denied (a refused export is the guard access.denied event)', () => {
    expect([...CHAT_ACTIONS]).not.toContain('chat.export_denied');
  });

  it('every action is assignable into the shared AuditEventInput.action union (compile-time guard)', () => {
    for (const action of CHAT_ACTIONS) {
      const a: ChatAction = action;
      const event: AuditEventInput = {
        actorType: 'SYSTEM',
        action: a,
        correlationId: correlationId(),
      };
      expect(event.action).toBe(action);
    }
  });
});
