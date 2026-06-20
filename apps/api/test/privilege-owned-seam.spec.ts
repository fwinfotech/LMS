/**
 * Feature 030 — the cycle-break / owned-seam proof (the 008 owned-seam precedent). The
 * RecordingPrivilegeRegistry is provided by RecordingModule with a SAFE-DEFAULT deriver
 * that yields NO privileged spans → the recording's FULL captured span is served. This
 * is the NON-WEAKENING default: with PrivilegeModule's real deriver ABSENT, the manifest
 * is the full span (the absence of the feature never relaxes a real exclusion). When
 * PrivilegeModule registers the real deriver, the manifest excludes the privileged spans.
 */
import { describe, expect, it } from 'vitest';
import {
  RecordingPrivilegeRegistry,
} from '../src/recording/recording-privilege.registry.js';
import { RecordingManifestService } from '../src/privilege/recording-manifest.service.js';

describe('Privilege owned-seam: the safe non-weakening registry default', () => {
  it('the DEFAULT registry deriver yields NO spans → the FULL captured span is served', async () => {
    // A fresh registry (PrivilegeModule has NOT registered the real deriver).
    const registry = new RecordingPrivilegeRegistry();
    const spans = await registry.current().privilegedSpansFor({
      organizationId: 'org-1',
      recordingId: 'rec-1',
      mediaSessionId: 'sess-1',
      captured: { startedAt: new Date(0), stoppedAt: new Date(1000) },
    });
    expect(spans).toEqual([]); // no exclusion

    const manifest = new RecordingManifestService().build({
      recordingId: 'rec-1',
      captured: { startedAt: new Date(0), stoppedAt: new Date(1000) },
      privileged: spans,
    });
    // The FULL captured span is one discoverable segment (non-weakening).
    expect(manifest.hasPrivilegedExclusion).toBe(false);
    expect(manifest.segments).toEqual([
      { startedAt: new Date(0), endedAt: new Date(1000) },
    ]);
  });

  it('registering a real deriver repoints the registry (the PrivilegeModule onModuleInit path)', async () => {
    const registry = new RecordingPrivilegeRegistry();
    registry.register({
      async privilegedSpansFor() {
        return [{ startedAt: new Date(300), endedAt: new Date(600) }];
      },
    });
    const spans = await registry.current().privilegedSpansFor({
      organizationId: 'org-1',
      recordingId: 'rec-1',
      mediaSessionId: 'sess-1',
      captured: { startedAt: new Date(0), stoppedAt: new Date(1000) },
    });
    const manifest = new RecordingManifestService().build({
      recordingId: 'rec-1',
      captured: { startedAt: new Date(0), stoppedAt: new Date(1000) },
      privileged: spans,
    });
    expect(manifest.hasPrivilegedExclusion).toBe(true);
    expect(manifest.segments).toEqual([
      { startedAt: new Date(0), endedAt: new Date(300) },
      { startedAt: new Date(600), endedAt: new Date(1000) },
    ]);
  });
});
