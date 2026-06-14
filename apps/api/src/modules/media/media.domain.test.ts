import { ValidationFailedError } from '@repo/shared-kernel';
import { describe, expect, it } from 'vitest';

import { MediaAsset } from './domain/media-asset';
import { validateUpload } from './domain/policy';

const now = new Date('2026-06-14T00:00:00Z');
const register = (declaredType = 'image/png') =>
  MediaAsset.register({
    id: 'm1',
    tenantId: 't1',
    ownerId: 'o1',
    intentKey: null,
    filename: 'f.png',
    declaredType,
    sizeBytes: 1000,
    storageKey: 't1/m1/f.png',
    occurredAt: now,
  });

describe('upload policy (FR-004)', () => {
  it('enforces the allow-list and per-type size limits', () => {
    expect(() => validateUpload('application/x-msdownload', 10)).toThrow(ValidationFailedError);
    expect(() => validateUpload('image/png', 999_999_999)).toThrow(ValidationFailedError);
    expect(() => validateUpload('image/png', 0)).toThrow(ValidationFailedError);
    expect(() => validateUpload('image/png', 1000)).not.toThrow();
  });
});

describe('MediaAsset lifecycle (Art. II)', () => {
  it('is pending then available after type-match + clean scan', () => {
    const a = register();
    expect(a.state).toBe('pending');
    expect(a.deliverable).toBe(false);
    a.beginProcessing();
    expect(a.state).toBe('scanning');
    a.resolve('image/png', 'clean', now);
    expect(a.state).toBe('available');
    expect(a.deliverable).toBe(true);
  });

  it('quarantines on content-type mismatch (never available)', () => {
    const a = register('image/png');
    a.beginProcessing();
    a.resolve('application/pdf', 'clean', now); // actual != declared
    expect(a.state).toBe('quarantined');
    expect(a.snapshot().scanResult).toBe('type_mismatch');
    expect(a.deliverable).toBe(false);
  });

  it('quarantines an infected file', () => {
    const a = register();
    a.beginProcessing();
    a.resolve('image/png', 'infected', now);
    expect(a.state).toBe('quarantined');
    expect(a.snapshot().scanResult).toBe('infected');
  });

  it('keeps a transient scan error retryable (stays scanning)', () => {
    const a = register();
    a.beginProcessing();
    a.resolve('image/png', 'error', now);
    expect(a.state).toBe('scanning');
    a.resolve('image/png', 'clean', now); // retry succeeds
    expect(a.state).toBe('available');
  });
});
