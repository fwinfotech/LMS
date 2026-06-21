import { randomBytes, timingSafeEqual } from 'node:crypto';

import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { argon2id } from '@noble/hashes/argon2.js';
import { checkPasswordPolicy } from '@repo/conferencing-domain';

import { AppException } from '../common/app.exception.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PASSWORD_BREACH_PORT, type PasswordBreachPort } from './password-breach.port.js';

/**
 * T021 — password hashing & policy (research R5).
 *
 * RECORDED KDF CHOICE: argon2id in pure JS via `@noble/hashes/argon2`
 * (audited, zero native builds — satisfies the standing decision's
 * "argon2id if pure-JS impl available" branch). Parameters default to the
 * OWASP profile m=19456 KiB, t=2, p=1 (env-tunable; tests lower them).
 * Stored PHC-encoded. The documented fallback — scrypt via node:crypto
 * (N=2^17, r=8, p=1) — can replace the hash routine behind this service if
 * pure-JS latency proves unacceptable on target hardware.
 */
const SALT_BYTES = 16;
const HASH_BYTES = 32;
const ARGON2_VERSION = 19; // 0x13

function b64(buffer: Uint8Array): string {
  return Buffer.from(buffer).toString('base64').replace(/=+$/u, '');
}

function unb64(value: string): Uint8Array {
  return new Uint8Array(Buffer.from(value, 'base64'));
}

@Injectable()
export class PasswordService {
  constructor(
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(PASSWORD_BREACH_PORT)
    private readonly breachList: PasswordBreachPort,
  ) {}

  /**
   * FR-002 at every password-set point: length rules + breach screening,
   * with a typed reason in the 400 envelope.
   */
  async assertCompliant(password: string): Promise<void> {
    const lengthViolation = checkPasswordPolicy(password);
    if (lengthViolation !== null) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'PASSWORD_POLICY_VIOLATION',
        'Password does not meet the platform policy',
        { details: { reason: lengthViolation } },
      );
    }
    if (await this.breachList.isBreached(password)) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'PASSWORD_POLICY_VIOLATION',
        'Password appears on a known-compromised-password list',
        { details: { reason: 'compromised' } },
      );
    }
  }

  async hash(password: string): Promise<string> {
    const { mKib, t, p } = this.env.argon2;
    const salt = new Uint8Array(randomBytes(SALT_BYTES));
    const digest = argon2id(new TextEncoder().encode(password), salt, {
      m: mKib,
      t,
      p,
      dkLen: HASH_BYTES,
    });
    return `$argon2id$v=${ARGON2_VERSION}$m=${mKib},t=${t},p=${p}$${b64(salt)}$${b64(digest)}`;
  }

  /** Verifies against the parameters recorded in the PHC string. */
  async verify(password: string, phc: string): Promise<boolean> {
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
    const digest = argon2id(new TextEncoder().encode(password), unb64(saltB64), {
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

  /** Unusable sentinel installed on erasure (FR-042) — verifies nothing. */
  erasedSentinel(): string {
    return `$erased$${b64(new Uint8Array(randomBytes(24)))}`;
  }
}
