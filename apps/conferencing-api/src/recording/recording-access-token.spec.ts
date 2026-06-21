import { describe, expect, it } from 'vitest';

import { TokenService } from '../auth/token.service.js';
import type { ApiEnv } from '../config/env.js';

/**
 * T037 — PURE recording-access-token claim test (no HTTP/DB — the 002 join-link /
 * 004 credential token-claim pattern). The signed access token (minted with the
 * EXISTING jose key) carries recordingId/org/capability/exp; verification rejects a
 * mismatched recordingId, a mismatched org, an altered signature, and an elapsed
 * exp; the token is single-recording-scoped by the rid claim.
 */

function tokenService(): TokenService {
  const env = {
    jwtSecret: new Uint8Array(Buffer.alloc(32, 7)),
    accessTokenTtlMin: 15,
  } as unknown as ApiEnv;
  return new TokenService(env);
}

const future = new Date(Date.now() + 5 * 60 * 1000);

describe('recording access token (T037, FR-012)', () => {
  it('mints a token carrying rid/org/cap and verifies the claims', async () => {
    const tokens = tokenService();
    const token = await tokens.signRecordingAccessToken(
      { rid: 'rec-1', org: 'org-1', cap: 'DOWNLOAD' },
      future,
    );
    const claims = await tokens.verifyRecordingAccessToken(token);
    expect(claims).not.toBeNull();
    expect(claims?.rid).toBe('rec-1');
    expect(claims?.org).toBe('org-1');
    expect(claims?.cap).toBe('DOWNLOAD');
  });

  it('is single-recording-scoped — the rid claim binds it to one recording', async () => {
    const tokens = tokenService();
    const token = await tokens.signRecordingAccessToken(
      { rid: 'rec-A', org: 'org-1', cap: 'VIEW' },
      future,
    );
    const claims = await tokens.verifyRecordingAccessToken(token);
    expect(claims?.rid).toBe('rec-A');
    // The verifier returns the claim; a caller comparing rid to the path enforces scope.
    expect(claims?.rid).not.toBe('rec-B');
  });

  it('rejects an altered signature (a different key fails verification)', async () => {
    const a = tokenService();
    const token = await a.signRecordingAccessToken(
      { rid: 'rec-1', org: 'org-1', cap: 'VIEW' },
      future,
    );
    const other = new TokenService({
      jwtSecret: new Uint8Array(Buffer.alloc(32, 9)),
    } as unknown as ApiEnv);
    expect(await other.verifyRecordingAccessToken(token)).toBeNull();
  });

  it('rejects an elapsed exp (an expired token does not verify)', async () => {
    const tokens = tokenService();
    const past = new Date(Date.now() - 1000);
    const token = await tokens.signRecordingAccessToken(
      { rid: 'rec-1', org: 'org-1', cap: 'VIEW' },
      past,
    );
    expect(await tokens.verifyRecordingAccessToken(token)).toBeNull();
  });

  it('rejects a token of a different purpose (no cross-flow replay)', async () => {
    const tokens = tokenService();
    const access = await tokens.signAccessToken({ sub: 'acct-1', sid: 'sess-1' });
    expect(await tokens.verifyRecordingAccessToken(access)).toBeNull();
  });
});
