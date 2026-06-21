import { describe, expect, it } from 'vitest';

import { redactEventForViewer } from './audit-redaction.js';
import type { AuditEventViewDto } from './dto/audit-events.dto.js';

/**
 * T017 — PURE unit test (no HTTP/DB) of the field-level redaction rule
 * (CRITICAL PATH (f), SC-009/FR-022/FR-023). The crafted-request-bypass case is
 * the integration assertion in US6's suite; this pins the pure rule.
 */

const event: AuditEventViewDto = {
  id: 'e1',
  sequence: 7,
  action: 'chat.private_message',
  actor: { type: 'ACCOUNT', kind: 'member', accountId: 'a1', displayName: 'Dr. Rao' },
  target: { type: 'ChatMessage', id: 'm1' },
  oldValue: null,
  newValue: {
    scope: 'PRIVATE',
    // content-bearing fields a support viewer must NEVER see
    messageBody: 'the secret therapy note',
    fileContent: 'base64…',
    recordingMedia: 's3://bucket/clip.mp4',
    // an ambiguous/unknown content field → default-deny for support
    transcript: 'full transcript text',
  },
  correlationId: 'c1',
  createdAt: '2026-06-12T10:00:00.000Z',
};

describe('redactEventForViewer — support profile', () => {
  it('retains metadata (action/actor/target/time/sequence) but strips content', () => {
    const view = redactEventForViewer(event, 'support');
    expect(view.action).toBe('chat.private_message');
    expect(view.actor.accountId).toBe('a1');
    expect(view.target?.id).toBe('m1');
    expect(view.sequence).toBe(7);
    expect(view.createdAt).toBe('2026-06-12T10:00:00.000Z');
    // the non-content metadata field stays
    expect((view.newValue as Record<string, unknown>)['scope']).toBe('PRIVATE');
    // every content-bearing field is absent
    const nv = view.newValue as Record<string, unknown>;
    expect(nv['messageBody']).toBeUndefined();
    expect(nv['fileContent']).toBeUndefined();
    expect(nv['recordingMedia']).toBeUndefined();
  });

  it('defaults an ambiguous content field to hidden (default-deny)', () => {
    const view = redactEventForViewer(event, 'support');
    expect((view.newValue as Record<string, unknown>)['transcript']).toBeUndefined();
  });
});

describe('redactEventForViewer — auditor / admin profiles', () => {
  it('auditor retains the full compliance-evidence fields', () => {
    const view = redactEventForViewer(event, 'auditor');
    const nv = view.newValue as Record<string, unknown>;
    expect(nv['messageBody']).toBe('the secret therapy note');
    expect(nv['scope']).toBe('PRIVATE');
  });

  it('admin retains more than the support redacted view', () => {
    const support = redactEventForViewer(event, 'support');
    const admin = redactEventForViewer(event, 'admin');
    const supportKeys = Object.keys(support.newValue as Record<string, unknown>);
    const adminKeys = Object.keys(admin.newValue as Record<string, unknown>);
    expect(adminKeys.length).toBeGreaterThan(supportKeys.length);
  });
});

describe('redactEventForViewer — baseline for every profile', () => {
  it('does not invent secret/token fields (the write-time scrub holds upstream)', () => {
    // The payload here carries no secrets/tokens (FR-016 strips them before
    // write); redaction never ADDS content. A null payload stays null.
    const nullEvent: AuditEventViewDto = { ...event, oldValue: null, newValue: null };
    for (const profile of ['support', 'auditor', 'admin'] as const) {
      const view = redactEventForViewer(nullEvent, profile);
      expect(view.oldValue).toBeNull();
      expect(view.newValue).toBeNull();
    }
  });
});
