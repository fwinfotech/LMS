import { randomBytes, scrypt, type ScryptOptions, timingSafeEqual } from 'node:crypto';

/**
 * Credential hashing (Art. III, §11). Uses Node's built-in scrypt — a memory-hard KDF — rather
 * than a native dependency, per the build constraint preferring `node:crypto` over new native deps.
 * Each digest is salted; verification is constant-time and never throws on a mismatch (uniform
 * failure: a wrong secret and an unknown account look identical to the caller).
 *
 * Digest format: `scrypt$<N>$<r>$<p>$<saltB64>$<hashB64>` — self-describing so parameters can be
 * tuned later without breaking old digests.
 */
// Tuned so a single hash stays in the low tens of milliseconds (off the hot read path).
const N = 16384; // CPU/memory cost
const R = 8;
const P = 1;
const KEYLEN = 32;
const SALT_BYTES = 16;
const OPTS: ScryptOptions = { N, r: R, p: P, maxmem: 64 * 1024 * 1024 };

const enc = (b: Buffer): string => b.toString('base64');

function derive(secret: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(secret.normalize('NFKC'), salt, KEYLEN, OPTS, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
}

/** Hash a plaintext secret into a self-describing, salted digest. */
export async function hashCredential(secret: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const hash = await derive(secret, salt);
  return `scrypt$${N}$${R}$${P}$${enc(salt)}$${enc(hash)}`;
}

/**
 * Verify a plaintext secret against a stored digest. Constant-time over the hash bytes; returns
 * false (never throws) for a wrong secret, a malformed digest, or a null/missing digest.
 */
export async function verifyCredential(
  secret: string,
  digest: string | null | undefined,
): Promise<boolean> {
  if (!digest) {
    // Spend a hash anyway to keep timing uniform between unknown-account and wrong-secret.
    await derive(secret, randomBytes(SALT_BYTES));
    return false;
  }
  const parts = digest.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    await derive(secret, randomBytes(SALT_BYTES));
    return false;
  }
  try {
    const salt = Buffer.from(parts[4]!, 'base64');
    const expected = Buffer.from(parts[5]!, 'base64');
    const actual = await derive(secret, salt);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}
