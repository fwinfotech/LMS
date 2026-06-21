/**
 * T074 — (FR-017/Assumptions): the V2 design assertion. NO co-editing/collaboration,
 * structured-intake-authoring, or annotation/overlay surface ships (the metadata
 * accommodation only). The FileAccessEventType enum is open (a future event type adds
 * additively); no co-edit/annotation action exists in FILE_ACTIONS.
 */
import { FILE_ACTIONS } from '@repo/conferencing-domain';
import { describe, expect, it } from 'vitest';

describe('Files — V2 extensibility design assertion (T074)', () => {
  it('FILE_ACTIONS contains NO co-edit / annotation / intake / collaboration action', () => {
    for (const action of FILE_ACTIONS) {
      expect(action).not.toMatch(/edit|annotat|intake|collab|overlay/i);
    }
  });

  it('the file action catalog is the secure-exchange + lifecycle set only (no authoring verbs)', () => {
    const expected = new Set([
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
    expect(new Set(FILE_ACTIONS)).toEqual(expected);
  });
});
