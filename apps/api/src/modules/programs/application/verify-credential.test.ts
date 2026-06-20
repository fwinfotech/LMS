import { describe, expect, it } from 'vitest';

import { FakeCredentialRepo } from './test-fakes';
import { VerifyCredentialService } from './verify-credential.service';

describe('051 VerifyCredentialService', () => {
  it('returns only { valid:false } for an unknown or empty serial (non-enumerable)', async () => {
    const svc = new VerifyCredentialService(new FakeCredentialRepo());
    expect(await svc.verifyBySerial('nope')).toEqual({ valid: false });
    expect(await svc.verifyBySerial('')).toEqual({ valid: false });
  });

  it('returns a minimal non-PII payload for a known serial', async () => {
    const repo = new FakeCredentialRepo();
    await repo.create({
      id: 'cred1',
      tenantId: 't1',
      programId: 'prog1',
      learnerId: 'learner1',
      serial: 'abc123',
      issuedAt: new Date('2026-06-20T10:00:00.000Z'),
    });
    const svc = new VerifyCredentialService(repo);
    const result = await svc.verifyBySerial('abc123');
    expect(result).toEqual({
      valid: true,
      programId: 'prog1',
      issuedAt: '2026-06-20T10:00:00.000Z',
    });
    // no learnerId / tenantId leaked
    expect(JSON.stringify(result)).not.toContain('learner1');
  });
});
