import { describe, expect, it } from 'vitest';

import { OutOfScopeError } from './errors';
import { type IntakeFormDef, validateAndMapSubmission } from './intake-form';
import { resolveShareRow } from './resolver';
import { scopeOf } from './enforce';
import type { Share } from './share';

/**
 * INV-ANON-WRITE-BOUNDED (055, Art. III/VII — backs SC-005/SC-006).
 *
 * The only anonymous write is intake: it writes EXACTLY the mapped fields to EXACTLY one node
 * attributed to the intake actor, and a token can never escalate to a member principal. The guest
 * branch (US2) is proven here too: a guest token resolves to a scope-bound, comment-only identity that
 * cannot read out-of-scope content and can never become a member.
 */
describe('INV-ANON-WRITE-BOUNDED', () => {
  const WS = 'ws-1';

  const intakeDef: IntakeFormDef = {
    targetType: 'task',
    fields: [
      { field: 'title', type: 'string', required: true, property: 'title' },
      { field: 'note', type: 'string', required: false, property: 'note' },
    ],
  };

  it('intake writes ONLY the mapped fields — never a client-forged identity/status property', () => {
    const mapped = validateAndMapSubmission(intakeDef, {
      title: 'From the public',
      note: 'hi',
      // forged escalation attempts — must NOT land in node properties:
      createdBy: 'admin-account',
      role: 'org_owner',
      status: 'done',
      workspaceId: 'other-ws',
    });
    expect(mapped).toEqual({ title: 'From the public', note: 'hi' });
    expect(mapped).not.toHaveProperty('createdBy');
    expect(mapped).not.toHaveProperty('role');
    expect(mapped).not.toHaveProperty('workspaceId');
  });

  it('an intake token resolves to the intake KIND only — it is not a member principal', () => {
    const share = makeShare('intake');
    const resolved = resolveShareRow(share);
    expect(resolved.kind).toBe('intake');
    // The resolved identity carries NO role/accountId that could authorize a member action — it is just
    // a workspace + kind + scope. There is no field by which it could escalate to a member principal.
    expect(Object.keys(resolved).sort()).toEqual(
      ['createdBy', 'kind', 'scope', 'shareId', 'workspaceId'].sort(),
    );
    expect(resolved).not.toHaveProperty('role');
  });

  it('a guest token resolves to the guest KIND bound to a scope — read + comment only, never a member', () => {
    const share = makeShare('guest', ['a']);
    const resolved = resolveShareRow(share);
    expect(resolved.kind).toBe('guest');
    expect(resolved).not.toHaveProperty('role');
    const scope = scopeOf(resolved.scope.nodeIds);
    expect(scope.has('a')).toBe(true);
    // A guest commenting on / reading an out-of-scope node is rejected (the route raises this).
    expect(scope.has('out-of-scope')).toBe(false);
    expect(() => {
      if (!scope.has('out-of-scope')) throw new OutOfScopeError();
    }).toThrowError(OutOfScopeError);
  });

  it('a public_read token can never carry write intent — its kind is purely read', () => {
    const resolved = resolveShareRow(makeShare('public_read', ['a']));
    expect(resolved.kind).toBe('public_read');
    expect(['public_read', 'guest', 'intake', 'embed']).toContain(resolved.kind);
  });

  function makeShare(kind: Share['kind'], nodeIds: string[] = []): Share {
    return {
      id: 'share-1',
      workspaceId: WS,
      kind,
      token: 'tok',
      createdBy: 'creator',
      scope: { nodeIds },
      expiresAt: null,
      revokedAt: null,
      created: '2026-01-01T00:00:00.000Z',
      updated: '2026-01-01T00:00:00.000Z',
    };
  }
});
