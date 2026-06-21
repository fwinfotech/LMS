import { createHash } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import type { PasswordBreachPort } from '../password-breach.port.js';

/**
 * T021 — bundled offline breach list (research R5). A deterministic SHA-1
 * set of widely-breached passwords; entries shorter than the 12-char policy
 * minimum can never reach this check but are kept for completeness. The
 * HIBP range-API adapter remains a documented, env-gated follow-up — no
 * network calls in the sign-up critical path (standing decision).
 */
const BREACHED_PASSWORDS: readonly string[] = [
  // Classic top-list entries (below the 12-char floor; unreachable but canonical).
  'password',
  '123456',
  '123456789',
  'qwerty',
  'iloveyou',
  'letmein',
  'dragon',
  'monkey',
  'sunshine',
  'princess',
  // Breached passwords that PASS the 12+ length rule — the operative set.
  'password12345',
  'password123456',
  'password1234567',
  'passw0rd12345',
  '123456789012',
  '1234567890123',
  '12345678901234',
  'qwertyuiop123',
  'qwertyuiopasdf',
  'iloveyou12345',
  'welcome123456',
  'letmein123456',
  'administrator',
  'adminadmin123',
  'football12345',
  'baseball12345',
  'superman12345',
  'sunshine12345',
  'princess12345',
  'trustno1trustno1',
  'whatever12345',
  'computer12345',
  'corporate123456',
  'changemeplease',
  'password!2345',
  'p@ssword12345',
  'thisismypassword',
  'mypassword123',
  'videomeet12345',
];

@Injectable()
export class BundledBreachListAdapter implements PasswordBreachPort {
  private readonly sha1Set: ReadonlySet<string>;

  constructor() {
    this.sha1Set = new Set(
      BREACHED_PASSWORDS.map((password) =>
        createHash('sha1').update(password, 'utf8').digest('hex'),
      ),
    );
  }

  isBreached(password: string): Promise<boolean> {
    const digest = createHash('sha1').update(password, 'utf8').digest('hex');
    return Promise.resolve(this.sha1Set.has(digest));
  }
}
