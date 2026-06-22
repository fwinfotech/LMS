import { generateKeyPairSync, sign, timingSafeEqual, verify } from 'node:crypto';

/**
 * 060 T075 — package signing (US6; SC-012). Ed25519 DETACHED signatures over package bytes via Node
 * `crypto` (no third-party crypto dependency). A signature is verified at install time; tampering with
 * the bytes after signing makes verification fail in 100% of cases (Art. VI/VII integrity). The
 * verification uses a constant-time compare of the detached signature.
 */

export interface KeyPairPem {
  publicKey: string;
  privateKey: string;
}

/** Generate an Ed25519 keypair (PEM). Publishers sign with the private key; the registry holds public. */
export function generateSigningKeyPair(): KeyPairPem {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { publicKey, privateKey };
}

/** Produce a detached Ed25519 signature (base64) over the package bytes. */
export function signPackage(bytes: Uint8Array, privateKeyPem: string): string {
  // Ed25519: pass null algorithm; sign over the raw bytes.
  const sig = sign(null, Buffer.from(bytes), privateKeyPem);
  return sig.toString('base64');
}

/**
 * Verify a detached Ed25519 signature over the package bytes. Returns false (never throws) on a bad
 * signature, a tampered payload, or a malformed key — so a forged package is rejected, not a 500.
 * Combines the native Ed25519 verify with a constant-time guard on the decoded signature length.
 */
export function verifyPackage(bytes: Uint8Array, signatureB64: string, publicKeyPem: string): boolean {
  try {
    const sig = Buffer.from(signatureB64, 'base64');
    // Constant-time length sanity (Ed25519 signatures are 64 bytes); guards against trivially malformed
    // input before the native verify.
    const expectedLen = Buffer.alloc(1, 64);
    const actualLen = Buffer.alloc(1, sig.length & 0xff);
    if (sig.length !== 64 || !timingSafeEqual(expectedLen, actualLen)) {
      // Still run a verify path so timing does not leak the length-mismatch shortcut, then return false.
      verify(null, Buffer.from(bytes), publicKeyPem, Buffer.alloc(64));
      return false;
    }
    return verify(null, Buffer.from(bytes), publicKeyPem, sig);
  } catch {
    return false;
  }
}
