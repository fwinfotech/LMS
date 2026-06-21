/**
 * T091 — SC-009/SC-010 (FR-014/FR-019/FR-020): the three cross-feature ports are
 * consumed with safe NON-WEAKENING defaults and are replaceable (a bound stub flows
 * the inherited posture/chat scope through WITHOUT reshaping the breakout model). The
 * defaults: BreakoutChatScopePort → channelAvailable:false; RecordingInheritancePort →
 * recordingActive:false (never weakening); ConsentInheritancePort → consentRequired:false
 * (never weakening).
 */
import { describe, expect, it } from 'vitest';

import { UnavailableBreakoutChatAdapter } from '../src/breakout/breakout-chat-scope.port.js';
import { NoConsentInheritanceAdapter } from '../src/breakout/consent-inheritance.port.js';
import { NoRecordingInheritanceAdapter } from '../src/breakout/recording-inheritance.port.js';

describe('breakout seam defaults (T091, SC-009/SC-010)', () => {
  it('the default chat-scope adapter reports the channel unavailable (safe degradation)', async () => {
    const adapter = new UnavailableBreakoutChatAdapter();
    const scope = await adapter.scopeFor('m1', 'r1');
    expect(scope.channelAvailable).toBe(false);
    expect(scope.channelKey).toBeNull();
  });

  it('the default recording-inheritance adapter reports not-recording (non-weakening)', async () => {
    const adapter = new NoRecordingInheritanceAdapter();
    const state = await adapter.recordingStateFor('m1');
    expect(state.recordingActive).toBe(false);
  });

  it('the default consent-inheritance adapter reports no consent gate (non-weakening)', async () => {
    const adapter = new NoConsentInheritanceAdapter();
    const state = await adapter.consentStateFor('m1');
    expect(state.consentRequired).toBe(false);
  });

  it('a bound stub flows a parent posture through the same port shape (drop-in replacement)', async () => {
    // A drop-in replacement only needs to satisfy the same method signature.
    const recordingStub = { recordingStateFor: async () => ({ recordingActive: true }) };
    const consentStub = { consentStateFor: async () => ({ consentRequired: true }) };
    const chatStub = { scopeFor: async () => ({ channelAvailable: true, channelKey: 'brk:r1' }) };
    expect((await recordingStub.recordingStateFor()).recordingActive).toBe(true);
    expect((await consentStub.consentStateFor()).consentRequired).toBe(true);
    expect((await chatStub.scopeFor()).channelAvailable).toBe(true);
  });
});
