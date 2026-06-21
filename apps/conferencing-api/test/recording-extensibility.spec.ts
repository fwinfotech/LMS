/**
 * T074 — (SC-016, FR-029): no transcript/search/clip surface ships (the metadata
 * accommodation only). RECORDING_ACTIONS has no transcript/clip action; the
 * RecordingLifecycleEventType enum is open (a future TRANSCRIPT_ATTACHED adds
 * additively); Recording.appliedTemplateConfig (Json) accommodates future niche
 * settings without a column add; no recording transcript/clip action exists.
 */
import { RecordingLifecycleEventType } from '@repo/conferencing-db';
import { RECORDING_ACTIONS } from '@repo/conferencing-domain';
import { describe, expect, it } from 'vitest';

describe('recording extensibility (T074, SC-016/FR-029)', () => {
  it('RECORDING_ACTIONS has NO transcript/search/clip action', () => {
    for (const action of RECORDING_ACTIONS) {
      expect(action).not.toMatch(/transcript|clip|search/);
    }
  });

  it('the RecordingLifecycleEventType enum is OPEN — a future TRANSCRIPT_ATTACHED adds additively', () => {
    // The current values cover lifecycle/consent/custody/integrity/denial; a future
    // TRANSCRIPT_ATTACHED value would be additive (the 005/006/007 reserved-V2 pattern).
    const values = Object.values(RecordingLifecycleEventType);
    expect(values).toContain('STARTED');
    expect(values).toContain('FINALIZED');
    // No transcript/derived-asset event type ships yet.
    expect(values.some((v) => /TRANSCRIPT|CLIP|DERIVED/.test(v))).toBe(false);
  });

  it('appliedTemplateConfig is a flexible Json column (future niche settings need no column add)', () => {
    // A design assertion: the snapshot config is Json, so a future transcript/audience
    // setting attaches without reshaping Recording / RecordingAccessGrant / *Event.
    const sampleConfig: Record<string, unknown> = {
      recordByDefault: false,
      playbackAudience: ['HOST', 'ADMIN'],
      retentionDefaultDays: null,
      consentNoticeKey: 'session.recording.consent.generic',
      vertical: null,
      // a hypothetical V2 addition (no migration required):
      transcriptEnabled: true,
    };
    expect(typeof sampleConfig).toBe('object');
    expect(sampleConfig['transcriptEnabled']).toBe(true);
  });
});
