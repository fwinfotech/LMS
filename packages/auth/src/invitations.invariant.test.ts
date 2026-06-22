import { ConflictError, ValidationFailedError } from '@repo/novaflow-shared-kernel';
import { describe, expect, it } from 'vitest';

import {
  consumeInvitation,
  type InvitationRecord,
  mintInvitation,
  verifyInvitation,
} from './invitations';

const makeRecord = (overrides: Partial<InvitationRecord> = {}): { record: InvitationRecord; token: string } => {
  const { token, tokenDigest } = mintInvitation();
  return {
    token,
    record: {
      workspaceId: 'w',
      email: 'Invitee@Example.com',
      role: 'member',
      tokenDigest,
      status: 'pending',
      ...overrides,
    },
  };
};

/**
 * INV-SINGLE-USE-INVITE (FR-023/FR-024, SC-010): an invite token consumes EXACTLY once and is
 * email-bound — it cannot be redeemed twice, nor bound to a different identity than the one invited.
 */
describe('INVARIANT INV-SINGLE-USE-INVITE', () => {
  it('a pending invite verifies and consumes once for the bound email', () => {
    const { record, token } = makeRecord();
    expect(verifyInvitation(token, record)).not.toBeNull();
    const consumed = consumeInvitation(token, record, 'invitee@example.com');
    expect(consumed.status).toBe('accepted');
  });

  it('email-bound: a different accepting email is rejected (cannot bind another identity)', () => {
    const { record, token } = makeRecord();
    expect(() => consumeInvitation(token, record, 'attacker@evil.com')).toThrow(ValidationFailedError);
  });

  it('single-use: re-consuming an accepted invite is a CONFLICT', () => {
    const { record, token } = makeRecord();
    const consumed = consumeInvitation(token, record, 'invitee@example.com');
    // The route layer would persist `accepted`; simulate the second attempt against that state.
    expect(() => consumeInvitation(token, consumed, 'invitee@example.com')).toThrow(ConflictError);
  });

  it('a revoked invite never verifies or consumes', () => {
    const { record, token } = makeRecord({ status: 'revoked' });
    expect(verifyInvitation(token, record)).toBeNull();
    expect(() => consumeInvitation(token, record, 'invitee@example.com')).toThrow(ConflictError);
  });

  it('a wrong/unknown token never verifies (constant-time digest compare)', () => {
    const { record } = makeRecord();
    expect(verifyInvitation('not-the-token', record)).toBeNull();
    expect(verifyInvitation('', record)).toBeNull();
    expect(() => consumeInvitation('not-the-token', record, 'invitee@example.com')).toThrow(
      ValidationFailedError,
    );
  });

  it('email match is case- and whitespace-insensitive', () => {
    const { record, token } = makeRecord({ email: 'mix@Case.io' });
    expect(consumeInvitation(token, record, '  MIX@case.IO ').status).toBe('accepted');
  });
});
