import { describe, expect, it } from 'vitest';

import { ApiError, isApiError } from './errors';
import {
  createShare,
  resolveEmbed,
  resolveShare,
  type Share,
  shareReason,
  submitIntake,
} from './shares';
import { created, errEnvelope, noContent, ok } from './test-support';
import type { HttpResponse } from './transport';

/** A minimal SharesRequest backed by a single canned response (the slice only sends one request). */
function reqWith(res: HttpResponse) {
  return { send: async () => res };
}

const share: Share = {
  id: 's1',
  workspaceId: 'ws1',
  kind: 'public_read',
  token: 'tok',
  createdBy: 'u1',
  scope: { nodeIds: ['a'] },
  expiresAt: null,
  revokedAt: null,
  created: '2026-06-21T00:00:00.000Z',
  updated: '2026-06-21T00:00:00.000Z',
};

describe('shares client slice (055 T018/T019)', () => {
  it('createShare unwraps .data', async () => {
    expect(await createShare(reqWith(created(share)), { kind: 'public_read', nodeIds: ['a'] })).toEqual(share);
  });

  it('resolveShare unwraps the resolved payload', async () => {
    const resolved = { kind: 'public_read' as const, nodes: [{ id: 'a', type: 'task', properties: {} }], edges: [] };
    expect(await resolveShare(reqWith(ok(resolved)), 'tok')).toEqual(resolved);
  });

  it('submitIntake unwraps the confirmation', async () => {
    const result = { nodeId: 'n1', confirmation: 'Thanks!' };
    expect(await submitIntake(reqWith(created(result)), 'tok', { title: 'x' })).toEqual(result);
  });

  // FR-031/SC-010: every error code maps to a typed ApiError; the precise reason is recoverable.
  const cases: Array<[number, string, string | undefined]> = [
    [404, 'NOT_FOUND', 'SHARE_NOT_FOUND'],
    [404, 'NOT_FOUND', 'SHARE_REVOKED'],
    [404, 'NOT_FOUND', 'SHARE_EXPIRED'],
    [403, 'FORBIDDEN', 'OUT_OF_SCOPE'],
    [422, 'VALIDATION_FAILED', 'INTAKE_CLOSED'],
    [429, 'RATE_LIMITED', undefined],
    [403, 'ENTITLEMENT_DENIED', undefined],
    [422, 'PARSE_ERROR', undefined],
  ];

  it.each(cases)('maps status %s code %s (reason %s) to a typed ApiError', async (status, code, reason) => {
    try {
      await resolveShare(reqWith(errEnvelope(status, code, 'nope', reason ? { reason } : undefined)), 'tok');
      throw new Error('expected throw');
    } catch (e) {
      expect(isApiError(e)).toBe(true);
      const err = e as ApiError;
      expect(err.code).toBe(code);
      expect(err.status).toBe(status);
      if (reason) expect(shareReason(err.details)).toBe(reason);
    }
  });

  it('PARSE_ERROR carries a line/column position', async () => {
    try {
      await resolveEmbed(reqWith(errEnvelope(422, 'PARSE_ERROR', 'bad', { line: 1, column: 5 })), 'tok');
      throw new Error('expected throw');
    } catch (e) {
      expect((e as ApiError).position).toEqual({ line: 1, column: 5 });
    }
  });

  it('revokeShare resolves on 204 and throws on an error envelope', async () => {
    const { revokeShare } = await import('./shares');
    await expect(revokeShare(reqWith(noContent()), 's1')).resolves.toBeUndefined();
    await expect(revokeShare(reqWith(errEnvelope(403, 'FORBIDDEN')), 's1')).rejects.toBeInstanceOf(ApiError);
  });
});
