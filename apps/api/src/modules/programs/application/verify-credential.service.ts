import { Inject, Injectable } from '@nestjs/common';

import type { ProgramCredentialRepositoryPort } from '../domain/ports';
import { PROGRAM_CREDENTIAL_REPOSITORY } from '../programs.tokens';

export type VerifyResult = { valid: false } | { valid: true; programId: string; issuedAt: string };

/**
 * Public program-credential verification (FR-013). Minimal, non-PII payload; an unknown serial yields
 * only `{ valid: false }` (non-enumerable). The serial is the only secret — the lookup is unscoped.
 */
@Injectable()
export class VerifyCredentialService {
  constructor(
    @Inject(PROGRAM_CREDENTIAL_REPOSITORY)
    private readonly credentials: ProgramCredentialRepositoryPort,
  ) {}

  async verifyBySerial(serial: string): Promise<VerifyResult> {
    if (!serial) return { valid: false };
    const c = await this.credentials.findBySerial(serial);
    if (!c) return { valid: false };
    return { valid: true, programId: c.programId, issuedAt: c.issuedAt.toISOString() };
  }
}
