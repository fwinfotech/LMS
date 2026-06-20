import { describe, expect, it } from 'vitest';

import { hashCredential, verifyCredential } from './credentials';

describe('credentials (scrypt KDF)', () => {
  it('round-trips: a digest verifies against its own secret', async () => {
    const digest = await hashCredential('correct horse battery staple');
    expect(await verifyCredential('correct horse battery staple', digest)).toBe(true);
  });

  it('rejects a wrong secret', async () => {
    const digest = await hashCredential('s3cret');
    expect(await verifyCredential('not-it', digest)).toBe(false);
  });

  it('uses a distinct salt per hash (same secret → different digests)', async () => {
    const a = await hashCredential('same');
    const b = await hashCredential('same');
    expect(a).not.toBe(b);
    expect(await verifyCredential('same', a)).toBe(true);
    expect(await verifyCredential('same', b)).toBe(true);
  });

  it('never throws on a null/malformed digest — returns false (uniform failure)', async () => {
    expect(await verifyCredential('x', null)).toBe(false);
    expect(await verifyCredential('x', undefined)).toBe(false);
    expect(await verifyCredential('x', 'garbage')).toBe(false);
    expect(await verifyCredential('x', 'scrypt$1$2')).toBe(false);
  });
});
