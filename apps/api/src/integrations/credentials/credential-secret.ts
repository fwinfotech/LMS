import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { argon2id } from '@noble/hashes/argon2.js';
import {
  ROLE_PERMISSIONS,
  type OrgRole,
  type Permission,
} from '@repo/shared';

/**
 * T016 — the PURE scope-bounds predicate + secret-format/hash helpers (feature
 * 019, SC-002/SC-003/SC-004). No I/O, no Nest DI — exercised directly by the
 * unit test. The secret is an argon2id one-way hash (the PasswordService
 * precedent, R10): verify-only, never reproduced, never logged. The plaintext is
 * returned exactly once at issue and never again.
 */

const SALT_BYTES = 16;
const HASH_BYTES = 32;
const ARGON2_VERSION = 19; // 0x13
// Fixed low-cost params for credential secrets (high-entropy 32-byte random
// secret — not a human password — so an expensive memory-hard profile is
// unnecessary; this keeps issue/verify fast on the public-API hot path).
const ARGON2_PARAMS = { m: 4096, t: 2, p: 1 } as const;

function b64(buffer: Uint8Array): string {
  return Buffer.from(buffer).toString('base64').replace(/=+$/u, '');
}

function unb64(value: string): Uint8Array {
  return new Uint8Array(Buffer.from(value, 'base64'));
}

/** A new opaque public key id (embedded in the presented credential). */
export function mintKeyId(): string {
  return `vmk_${randomUUID().replace(/-/gu, '')}`;
}

/**
 * Mint a credential secret. Returns the public `keyId`, the high-entropy
 * `plaintext` (returned once), and the presentable `presented` form
 * `vmk_<keyId>.<plaintext>` the caller presents on the public API.
 */
export function mintSecret(): {
  keyId: string;
  plaintext: string;
  presented: string;
} {
  const keyId = mintKeyId();
  const plaintext = randomBytes(32).toString('base64url');
  return { keyId, plaintext, presented: `${keyId}.${plaintext}` };
}

/** Parse a presented credential `vmk_<keyId>.<plaintext>` into its parts. */
export function parsePresentedSecret(
  presented: string,
): { keyId: string; plaintext: string } | null {
  const dot = presented.indexOf('.');
  if (dot <= 0 || dot === presented.length - 1) return null;
  const keyId = presented.slice(0, dot);
  const plaintext = presented.slice(dot + 1);
  if (!keyId.startsWith('vmk_')) return null;
  return { keyId, plaintext };
}

/** One-way argon2id hash of the secret plaintext (PHC-encoded). NEVER reversible. */
export function hashSecret(plaintext: string): string {
  const { m, t, p } = ARGON2_PARAMS;
  const salt = new Uint8Array(randomBytes(SALT_BYTES));
  const digest = argon2id(new TextEncoder().encode(plaintext), salt, {
    m,
    t,
    p,
    dkLen: HASH_BYTES,
  });
  return `$argon2id$v=${ARGON2_VERSION}$m=${m},t=${t},p=${p}$${b64(salt)}$${b64(digest)}`;
}

/** Constant-time verify of a presented secret against a stored hash. */
export function verifySecret(presented: string, phc: string): boolean {
  const match =
    /^\$argon2id\$v=(\d+)\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/u.exec(
      phc,
    );
  if (match === null) return false;
  const [, , mStr, tStr, pStr, saltB64, hashB64] = match;
  if (
    mStr === undefined ||
    tStr === undefined ||
    pStr === undefined ||
    saltB64 === undefined ||
    hashB64 === undefined
  ) {
    return false;
  }
  const expected = unb64(hashB64);
  const digest = argon2id(new TextEncoder().encode(presented), unb64(saltB64), {
    m: Number(mStr),
    t: Number(tStr),
    p: Number(pStr),
    dkLen: expected.length,
  });
  return (
    digest.length === expected.length &&
    timingSafeEqual(Buffer.from(digest), Buffer.from(expected))
  );
}

/** Thrown by the pure predicate; the service maps it to the typed 403/400. */
export class ScopeBoundsError extends Error {
  constructor(
    readonly code: 'INTEGRATION_SCOPE_EXCEEDS_ISSUER' | 'VALIDATION_FAILED',
    message: string,
  ) {
    super(message);
    this.name = 'ScopeBoundsError';
  }
}

/**
 * The no-escalation invariant (FR-007/C5). A `mappedRole` + `permissionSubset`
 * issued by `issuerRole` within `orgFeatureEntitlements` is within bounds iff:
 *
 * - every `permissionSubset` member is a permission of `mappedRole`
 *   (a subset never broadens the mapped role's grant) — else VALIDATION_FAILED;
 * - the mapped role does not OUT-RANK the issuer (the issuer's role permissions
 *   ⊇ the mapped role's permissions) — a credential never grants more than its
 *   issuer holds — else INTEGRATION_SCOPE_EXCEEDS_ISSUER;
 * - the effective permission set is within the org's entitlements (the
 *   entitlement-gated checks happen at call time via the SAME EntitlementService;
 *   at issue we reject a mapped role beyond the issuer, the structural bound).
 */
export function assertScopeWithinBounds(
  mappedRole: OrgRole,
  permissionSubset: readonly string[],
  issuerRole: OrgRole,
): void {
  const mappedPerms = ROLE_PERMISSIONS[mappedRole];

  // Every subset member must be a real permission of the mapped role.
  for (const member of permissionSubset) {
    if (!mappedPerms.has(member as Permission)) {
      throw new ScopeBoundsError(
        'VALIDATION_FAILED',
        `permissionSubset member "${member}" is not granted by role ${mappedRole}`,
      );
    }
  }

  // The mapped role must not out-rank the issuer: the issuer must hold every
  // permission the mapped role holds (separation of duties — no escalation).
  const issuerPerms = ROLE_PERMISSIONS[issuerRole];
  for (const perm of mappedPerms) {
    if (!issuerPerms.has(perm)) {
      throw new ScopeBoundsError(
        'INTEGRATION_SCOPE_EXCEEDS_ISSUER',
        `mappedRole ${mappedRole} out-ranks the issuer ${issuerRole}`,
      );
    }
  }
}
