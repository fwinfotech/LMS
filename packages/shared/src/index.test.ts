import { describe, expect, it } from 'vitest';
import {
  BREAKOUT_ACTIONS,
  CHAT_ACTIONS,
  correlationId,
  FILE_ACTIONS,
  RECORDING_ACTIONS,
  SCREEN_SHARE_ACTIONS,
  TEMPLATE_ACTIONS,
  toUserId,
  z,
  type AuditEventInput,
  type BreakoutAction,
  type ChatAction,
  type FileAction,
  type RecordingAction,
  type ScreenShareAction,
  type TemplateAction,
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

describe('BREAKOUT_ACTIONS (feature 007, T011)', () => {
  it('contains exactly the 13 expected breakout action strings', () => {
    expect([...BREAKOUT_ACTIONS]).toEqual([
      'breakout.opened',
      'breakout.closed',
      'breakout.room_created',
      'breakout.assigned',
      'breakout.moved',
      'breakout.returned_all',
      'breakout.auto_assigned',
      'breakout.timer_set',
      'breakout.timer_extended',
      'breakout.timer_expired',
      'breakout.observer_joined',
      'breakout.observer_left',
      'breakout.action_denied',
    ]);
    expect(new Set(BREAKOUT_ACTIONS).size).toBe(BREAKOUT_ACTIONS.length);
  });

  it('does NOT contain breakout.read (a self-read is not trust-relevant — the 004/006 convention)', () => {
    expect([...BREAKOUT_ACTIONS]).not.toContain('breakout.read');
  });

  it('contains the three SYSTEM-or-denial actions (timer_expired, returned_all, action_denied)', () => {
    expect([...BREAKOUT_ACTIONS]).toContain('breakout.timer_expired');
    expect([...BREAKOUT_ACTIONS]).toContain('breakout.returned_all');
    expect([...BREAKOUT_ACTIONS]).toContain('breakout.action_denied');
  });

  it('every action is assignable into the shared AuditEventInput.action union (compile-time guard)', () => {
    for (const action of BREAKOUT_ACTIONS) {
      const a: BreakoutAction = action;
      const event: AuditEventInput = {
        actorType: 'SYSTEM',
        action: a,
        correlationId: correlationId(),
      };
      expect(event.action).toBe(action);
    }
  });
});

describe('RECORDING_ACTIONS (feature 008, T010)', () => {
  it('contains exactly the 17 expected recording action strings', () => {
    expect([...RECORDING_ACTIONS]).toEqual([
      'recording.started',
      'recording.stopped',
      'recording.finalized',
      'recording.failed',
      'recording.consent_decision',
      'recording.start_denied',
      'recording.stop_denied',
      'recording.access_url_issued',
      'recording.viewed',
      'recording.downloaded',
      'recording.access_denied',
      'recording.integrity_verified',
      'recording.integrity_mismatch',
      'recording.retention_deleted',
      'recording.legal_hold_applied',
      'recording.legal_hold_suppressed',
      'recording.legal_hold_lifted',
    ]);
    expect(RECORDING_ACTIONS.length).toBe(17);
    expect(new Set(RECORDING_ACTIONS).size).toBe(RECORDING_ACTIONS.length);
  });

  it('does NOT contain recording.read (a self-read / library / access-log read is not audited)', () => {
    expect([...RECORDING_ACTIONS]).not.toContain('recording.read');
  });

  it('does NOT contain any transcript/clip action (V2 — no transcript/search/clip surface, SC-016)', () => {
    for (const action of RECORDING_ACTIONS) {
      expect(action).not.toMatch(/transcript|clip/);
    }
  });

  it('contains the SYSTEM-or-denial actions (retention_deleted, legal_hold_suppressed, *_denied)', () => {
    for (const action of [
      'recording.retention_deleted',
      'recording.legal_hold_suppressed',
      'recording.start_denied',
      'recording.stop_denied',
      'recording.access_denied',
    ] as const) {
      expect([...RECORDING_ACTIONS]).toContain(action);
    }
  });

  it('contains the access actions (access_url_issued, viewed, downloaded)', () => {
    for (const action of [
      'recording.access_url_issued',
      'recording.viewed',
      'recording.downloaded',
    ] as const) {
      expect([...RECORDING_ACTIONS]).toContain(action);
    }
  });

  it('every action is assignable into the shared AuditEventInput.action union (compile-time guard)', () => {
    for (const action of RECORDING_ACTIONS) {
      const a: RecordingAction = action;
      const event: AuditEventInput = {
        actorType: 'SYSTEM',
        action: a,
        correlationId: correlationId(),
      };
      expect(event.action).toBe(action);
    }
  });
});

describe('FILE_ACTIONS (feature 010, T010)', () => {
  it('contains exactly the 12 expected file action strings + no duplicates', () => {
    expect([...FILE_ACTIONS]).toEqual([
      'file.uploaded',
      'file.version_added',
      'file.viewed',
      'file.downloaded',
      'file.access_granted',
      'file.access_revoked',
      'file.quarantined',
      'file.expired',
      'file.deleted',
      'file.access_denied',
      'file.integrity_mismatch',
      'file.upload_rejected',
    ]);
    expect(FILE_ACTIONS.length).toBe(12);
    expect(new Set(FILE_ACTIONS).size).toBe(FILE_ACTIONS.length);
  });

  it('does NOT contain file.read / file.listed (a list / library / access-log read is not audited)', () => {
    expect([...FILE_ACTIONS]).not.toContain('file.read');
    expect([...FILE_ACTIONS]).not.toContain('file.listed');
  });

  it('does NOT contain any co-edit/annotation action (V2 — no co-edit/intake/annotation surface)', () => {
    for (const action of FILE_ACTIONS) {
      expect(action).not.toMatch(/edit|annotat|intake|collab/);
    }
  });

  it('contains the SYSTEM/denial actions (expired, deleted, quarantined, *_denied, *_mismatch, *_rejected)', () => {
    for (const action of [
      'file.expired',
      'file.deleted',
      'file.quarantined',
      'file.access_denied',
      'file.integrity_mismatch',
      'file.upload_rejected',
    ] as const) {
      expect([...FILE_ACTIONS]).toContain(action);
    }
  });

  it('contains the access actions (viewed, downloaded)', () => {
    for (const action of ['file.viewed', 'file.downloaded'] as const) {
      expect([...FILE_ACTIONS]).toContain(action);
    }
  });

  it('every action is assignable into the shared AuditEventInput.action union (compile-time guard)', () => {
    for (const action of FILE_ACTIONS) {
      const a: FileAction = action;
      const event: AuditEventInput = {
        actorType: 'SYSTEM',
        action: a,
        correlationId: correlationId(),
      };
      expect(event.action).toBe(action);
    }
  });
});

describe('TEMPLATE_ACTIONS (feature 011, T010)', () => {
  it('contains exactly the 7 expected template action strings + no duplicates', () => {
    expect([...TEMPLATE_ACTIONS]).toEqual([
      'template.created',
      'template.cloned',
      'template.updated',
      'template.archived',
      'template.selected',
      'template.required_step_satisfied',
      'template.required_step_blocked',
    ]);
    expect(TEMPLATE_ACTIONS.length).toBe(7);
    expect(new Set(TEMPLATE_ACTIONS).size).toBe(TEMPLATE_ACTIONS.length);
  });

  it('does NOT contain template.read / template.listed (a catalog list / self-read is not audited)', () => {
    expect([...TEMPLATE_ACTIONS]).not.toContain('template.read');
    expect([...TEMPLATE_ACTIONS]).not.toContain('template.listed');
  });

  it('does NOT contain template.clone_denied / *_denied (a non-Admin attempt is access.denied)', () => {
    for (const action of TEMPLATE_ACTIONS) {
      expect(action).not.toMatch(/_denied$/);
    }
  });

  it('every action is assignable into the shared AuditEventInput.action union (compile-time guard)', () => {
    for (const action of TEMPLATE_ACTIONS) {
      const a: TemplateAction = action;
      const event: AuditEventInput = {
        actorType: 'SYSTEM',
        action: a,
        correlationId: correlationId(),
      };
      expect(event.action).toBe(action);
    }
  });
});
