import { randomBytes } from 'node:crypto';

/**
 * A fixed-size set of single-use backup codes (040 FR-010/017). Raw codes are exposed EXACTLY ONCE at
 * issue (`raw()`); only KEYED hashes are ever persisted, so a leaked store never yields a usable code.
 * Hashing is NOT done here — it is delegated to the injected {@link RecoveryCodeHasherPort} so the codes
 * are protected with a keyed/slow function (HMAC-SHA256 with the federation secret-box key) rather than a
 * bare digest the domain could compute. This class owns only entropy + the stable normalization used at
 * both persist and challenge time. Matching at challenge time is by hash, and the repository enforces
 * single-use by claiming the row (`usedAt`). Regeneration mints a fresh set with a new generationId,
 * which the repository uses to invalidate every prior code (SC-004).
 */
const DEFAULT_SET_SIZE = 10;
// >=10 random bytes (80 bits) per code — well above the prior 40-bit codes (security hardening 040).
const CODE_BYTES = 10; // 20 hex chars, formatted as four 5-char groups

export class RecoveryCodeSet {
  private constructor(
    private readonly rawCodes: readonly string[],
    readonly generationId: string,
  ) {}

  /** Mint a fresh set of `size` random codes under `generationId`. */
  static generate(generationId: string, size = DEFAULT_SET_SIZE): RecoveryCodeSet {
    const codes: string[] = [];
    for (let i = 0; i < size; i += 1) codes.push(formatCode(randomBytes(CODE_BYTES)));
    return new RecoveryCodeSet(codes, generationId);
  }

  /** The plaintext codes — shown to the member ONCE at issue, never stored, never logged. */
  raw(): readonly string[] {
    return this.rawCodes;
  }

  /**
   * Stable normalization applied before hashing (strip formatting, lowercase) so a code is matched
   * regardless of how the member re-types it. The keyed hash itself is computed by the hasher port.
   */
  static normalize(code: string): string {
    return code.replace(/[\s-]+/g, '').toLowerCase();
  }
}

const formatCode = (bytes: Buffer): string => {
  const hex = bytes.toString('hex'); // 20 chars for 10 bytes
  return `${hex.slice(0, 5)}-${hex.slice(5, 10)}-${hex.slice(10, 15)}-${hex.slice(15, 20)}`;
};
