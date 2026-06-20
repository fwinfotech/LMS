import { createHash } from 'node:crypto';

/**
 * One-way hash of a guardian account id for the consent ledger evidence (INV-9, FR-004/FR-012). The
 * append-only ledger must NEVER carry the cleartext guardian identity — provenance is preserved, raw PII
 * is not. The cleartext linkage lives only in `guardian_link`. Truncated to match 009's evidence hash.
 */
export const hashGuardianRef = (guardianAccountId: string): string =>
  createHash('sha256').update(`guardian:${guardianAccountId}`).digest('hex').slice(0, 32);
