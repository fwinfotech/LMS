import { describe, expect, it } from 'vitest';

import { generateSigningKeyPair, signPackage, verifyPackage } from './signing';

/**
 * INVARIANT: package-signature-integrity (060 SC-012, Art. VI/VII).
 *
 * Tampering with package bytes after signing makes verification fail in 100% of cases (Ed25519
 * detached signature, constant-time compare). A valid signature over untampered bytes always verifies.
 */
describe('INVARIANT package-signature-integrity (SC-012)', () => {
  it('an untampered package verifies; a tampered one fails 100% of the time', () => {
    const { publicKey, privateKey } = generateSigningKeyPair();
    for (let i = 0; i < 50; i++) {
      const bytes = new TextEncoder().encode(`package-${i}-${Math.random()}`);
      const sig = signPackage(bytes, privateKey);
      expect(verifyPackage(bytes, sig, publicKey)).toBe(true);

      // Flip one byte → must fail.
      const tampered = Uint8Array.from(bytes);
      tampered[i % tampered.length] = (tampered[i % tampered.length]! ^ 0xff) & 0xff;
      expect(verifyPackage(tampered, sig, publicKey)).toBe(false);
    }
  });

  it('a wrong public key fails verification', () => {
    const a = generateSigningKeyPair();
    const b = generateSigningKeyPair();
    const bytes = new TextEncoder().encode('x');
    const sig = signPackage(bytes, a.privateKey);
    expect(verifyPackage(bytes, sig, b.publicKey)).toBe(false);
  });

  it('a malformed signature never throws — it returns false', () => {
    const { publicKey } = generateSigningKeyPair();
    const bytes = new TextEncoder().encode('x');
    expect(verifyPackage(bytes, 'not-base64-!!!', publicKey)).toBe(false);
    expect(verifyPackage(bytes, '', publicKey)).toBe(false);
  });
});
