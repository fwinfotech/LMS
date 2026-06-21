/**
 * T048 — pure unit test for the default FileLinkPort (SC-007, FR-013). The safe
 * default UnavailableFileLinkAdapter reports any ref/viewer as renderable but NOT
 * accessible — a chat link can never confer access the recipient does not already
 * hold (default-deny at the file owner). Pins the seam contract so 010's real
 * adapter is a drop-in replacement.
 */
import { describe, expect, it } from 'vitest';

import { UnavailableFileLinkAdapter } from '../src/chat/file-link.port.js';

describe('UnavailableFileLinkAdapter (T048, SC-007)', () => {
  const adapter = new UnavailableFileLinkAdapter();

  it('returns { renderable:true, accessible:false } for any ref/viewer', async () => {
    expect(await adapter.resolveAccess('file:abc', 'acct:1')).toEqual({
      renderable: true,
      accessible: false,
    });
    expect(await adapter.resolveAccess('file:xyz', 'guest:9')).toEqual({
      renderable: true,
      accessible: false,
    });
  });

  it('never grants access — the chat link confers nothing on its own', async () => {
    for (const ref of ['a', 'b', 'c']) {
      const access = await adapter.resolveAccess(ref, 'acct:viewer');
      expect(access.accessible).toBe(false);
      expect(access.renderable).toBe(true);
    }
  });
});
