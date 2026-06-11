/**
 * T036 — pure unit test for the private-pair resolver (CRITICAL PATH, SC-004,
 * FR-008). Side-effect-free: no DB, no SDK, no socket. Pins the default-deny matrix
 * (data-model.md machine) so a future change is explicit (Article VI):
 *   HOST↔ASSISTANT     → ALLOW always
 *   HOST↔PARTICIPANT   → ALLOW iff allowHostParticipantPrivate
 *   ASSISTANT↔PARTICIPANT → ALLOW iff allowAssistantParticipantPrivate
 *   PARTICIPANT↔PARTICIPANT → DENY always (not a toggle)
 *   any other / ambiguous → DENY
 */
import { describe, expect, it } from 'vitest';
import { resolvePrivatePair } from '../src/chat/chat-private.service.js';

type Role = 'HOST' | 'ASSISTANT' | 'PARTICIPANT';

function resolve(
  senderRole: Role,
  recipientRole: Role,
  hp = false,
  ap = false,
): 'ALLOW' | 'DENY' {
  return resolvePrivatePair({
    senderRole,
    recipientRole,
    allowHostParticipantPrivate: hp,
    allowAssistantParticipantPrivate: ap,
  });
}

describe('resolvePrivatePair (T036, SC-004)', () => {
  it('HOST↔ASSISTANT is ALLOW always (both directions), regardless of toggles', () => {
    expect(resolve('HOST', 'ASSISTANT')).toBe('ALLOW');
    expect(resolve('ASSISTANT', 'HOST')).toBe('ALLOW');
    expect(resolve('HOST', 'ASSISTANT', false, false)).toBe('ALLOW');
  });

  it('HOST↔PARTICIPANT is ALLOW iff allowHostParticipantPrivate (default-deny)', () => {
    expect(resolve('HOST', 'PARTICIPANT')).toBe('DENY');
    expect(resolve('PARTICIPANT', 'HOST')).toBe('DENY');
    expect(resolve('HOST', 'PARTICIPANT', true, false)).toBe('ALLOW');
    expect(resolve('PARTICIPANT', 'HOST', true, false)).toBe('ALLOW');
    // The assistant toggle does not enable the host pair.
    expect(resolve('HOST', 'PARTICIPANT', false, true)).toBe('DENY');
  });

  it('ASSISTANT↔PARTICIPANT is ALLOW iff allowAssistantParticipantPrivate (default-deny)', () => {
    expect(resolve('ASSISTANT', 'PARTICIPANT')).toBe('DENY');
    expect(resolve('PARTICIPANT', 'ASSISTANT')).toBe('DENY');
    expect(resolve('ASSISTANT', 'PARTICIPANT', false, true)).toBe('ALLOW');
    expect(resolve('PARTICIPANT', 'ASSISTANT', false, true)).toBe('ALLOW');
    // The host toggle does not enable the assistant pair.
    expect(resolve('ASSISTANT', 'PARTICIPANT', true, false)).toBe('DENY');
  });

  it('PARTICIPANT↔PARTICIPANT is DENY always — not a toggle (the headline guarantee)', () => {
    expect(resolve('PARTICIPANT', 'PARTICIPANT')).toBe('DENY');
    expect(resolve('PARTICIPANT', 'PARTICIPANT', true, true)).toBe('DENY');
  });

  it('staff peers (HOST↔HOST, ASSISTANT↔ASSISTANT) are ALLOW (same trust tier)', () => {
    expect(resolve('HOST', 'HOST')).toBe('ALLOW');
    expect(resolve('ASSISTANT', 'ASSISTANT')).toBe('ALLOW');
  });
});
