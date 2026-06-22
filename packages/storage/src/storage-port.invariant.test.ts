import { describe, expect, it } from 'vitest';

import { assertKeyInWorkspace, buildKey } from './keys';
import { MemoryStorageAdapter } from './memory-adapter';

/**
 * INVARIANT INV-SIGNED-URL-SCOPED — every presigned URL is scoped to exactly one object key and stops
 * working past its TTL; an upload URL cannot be repurposed to write a second/different key, and a stored
 * key can never address another tenant's prefix (Art. II, FR-002, edge case "Signed URL expiry/replay").
 */
describe('INVARIANT INV-SIGNED-URL-SCOPED', () => {
  const ttl = 900;

  it('an upload URL writes ONLY its one key — a different key is rejected', async () => {
    const store = new MemoryStorageAdapter();
    const key = buildKey('attachments', 'ws-1', 'att-1');
    const signed = await store.presignUpload({ key, contentType: 'text/plain', maxSize: 1000, ttlSec: ttl });

    // Repurposing the same URL to a DIFFERENT key is refused (no cross-key write).
    const other = buildKey('attachments', 'ws-1', 'att-2');
    expect(() => store.putBytes(signed.url, other, new Uint8Array([1, 2, 3]))).toThrow(/Mismatch/);

    // The declared key writes successfully.
    expect(store.putBytes(signed.url, key, new Uint8Array([1, 2, 3]), 'text/plain')).toBe(3);
    expect(store.has(key)).toBe(true);
    expect(store.has(other)).toBe(false);
  });

  it('an upload URL cannot be used to write a SECOND object (single use)', async () => {
    const store = new MemoryStorageAdapter();
    const key = buildKey('attachments', 'ws-1', 'att-1');
    const signed = await store.presignUpload({ key, contentType: 'text/plain', maxSize: 1000, ttlSec: ttl });
    store.putBytes(signed.url, key, new Uint8Array([1]), 'text/plain');
    // A second PUT on the same (consumed) URL fails — it cannot be replayed.
    expect(() => store.putBytes(signed.url, key, new Uint8Array([2]), 'text/plain')).toThrow();
  });

  it('a URL fails after its TTL', async () => {
    let now = 1_000_000;
    const store = new MemoryStorageAdapter(() => now);
    const key = buildKey('attachments', 'ws-1', 'att-1');
    const signed = await store.presignUpload({ key, contentType: 'text/plain', maxSize: 1000, ttlSec: 1 });
    now += 2000; // past the 1s TTL
    expect(() => store.putBytes(signed.url, key, new Uint8Array([1]), 'text/plain')).toThrow(/Expired/);
  });

  it('a download URL fails after its TTL', async () => {
    let now = 2_000_000;
    const store = new MemoryStorageAdapter(() => now);
    const key = buildKey('attachments', 'ws-1', 'att-1');
    store.putObjectDirect(key, new Uint8Array([9]), 'text/plain');
    const signed = await store.presignDownload({ key, ttlSec: 1, filename: 'f.txt', contentType: 'text/plain' });
    now += 5000;
    expect(() => store.getBytes(signed.url)).toThrow(/Expired/);
  });

  it('the size cap is enforced on the simulated PUT', async () => {
    const store = new MemoryStorageAdapter();
    const key = buildKey('attachments', 'ws-1', 'att-1');
    const signed = await store.presignUpload({ key, contentType: 'text/plain', maxSize: 2, ttlSec: ttl });
    expect(() => store.putBytes(signed.url, key, new Uint8Array([1, 2, 3]), 'text/plain')).toThrow(/TooLarge/);
  });

  it('buildKey/parser refuse a key whose workspace prefix differs (no cross-prefix)', () => {
    const key = buildKey('attachments', 'ws-1', 'att-1');
    expect(key).toBe('attachments/ws-1/att-1');
    // Parsing under the OWNING workspace succeeds.
    expect(assertKeyInWorkspace(key, 'attachments', 'ws-1')).toEqual({ workspaceId: 'ws-1', attachmentId: 'att-1' });
    // Parsing under ANOTHER workspace refuses — a key can never address another tenant's prefix.
    expect(() => assertKeyInWorkspace(key, 'attachments', 'ws-2')).toThrow(/does not belong/);
    // A malformed key is refused.
    expect(() => assertKeyInWorkspace('attachments/ws-1', 'attachments', 'ws-1')).toThrow(/Malformed/);
  });
});
