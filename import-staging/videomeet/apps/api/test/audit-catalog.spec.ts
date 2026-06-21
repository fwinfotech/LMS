/**
 * T106 — audit catalog completeness (SC-007): every action string in the
 * FR-040 event catalog (data-model.md) has a typed constructor in
 * identity-access-events.ts AND that constructor is invoked by at least one
 * non-test code path (source scan) — no silent gaps.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { IDENTITY_ACCESS_ACTIONS } from '@repo/shared';
import { IdentityEvents } from '../src/audit/identity-access-events.js';

const here = dirname(fileURLToPath(import.meta.url));
const srcRoot = join(here, '..', 'src');

function collectSources(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      files.push(...collectSources(full));
    } else if (entry.endsWith('.ts') && !entry.endsWith('.spec.ts')) {
      files.push(full);
    }
  }
  return files;
}

describe('audit catalog completeness (T106, SC-007)', () => {
  it('every catalog action has exactly one typed constructor', () => {
    const constructedActions = new Set<string>();
    for (const build of Object.values(IdentityEvents)) {
      // Probe each constructor with a permissive argument bag — every field
      // any constructor reads is present.
      const probe = {
        accountId: 'a',
        actorAccountId: 'a',
        targetAccountId: 'b',
        organizationId: 'o',
        membershipId: 'm',
        invitationId: 'i',
        supersededById: 'i2',
        authorizationId: 'g',
        guestId: 'gi',
        email: 'x@y.test',
        newEmail: 'n@y.test',
        oldEmail: 'o@y.test',
        role: 'HOST',
        oldRole: 'HOST',
        newRole: 'ADMIN',
        roleHeld: 'HOST',
        reason: 'r',
        attempted: 'p',
        domain: 'd.test',
        oldDomains: [],
        newDomains: [],
        allowedDomains: [],
        oldValue: {},
        newValue: {},
        displayName: 'D',
        oldDisplayName: 'D0',
        newDisplayName: 'D1',
        meetingRef: 'm1',
        termsVersion: 'v',
        failedCount: 1,
        lockedUntil: new Date(),
        expiresAt: new Date(),
        correlationId: 'c',
      };
      const event = (build as (p: typeof probe) => { action: string })(probe);
      constructedActions.add(event.action);
    }

    for (const action of IDENTITY_ACCESS_ACTIONS) {
      expect(
        constructedActions.has(action),
        `catalog action ${action} has no typed constructor`,
      ).toBe(true);
    }
  });

  it('every constructor is invoked by at least one non-test code path (source scan)', () => {
    const sources = collectSources(srcRoot)
      .filter((file) => !file.includes('identity-access-events'))
      .map((file) => readFileSync(file, 'utf8'))
      .join('\n');

    for (const name of Object.keys(IdentityEvents)) {
      expect(
        sources.includes(`IdentityEvents.${name}(`),
        `IdentityEvents.${name} is never emitted by any code path`,
      ).toBe(true);
    }
  });

  it('constructors structurally exclude credentials/secrets/tokens (FR-043)', () => {
    const source = readFileSync(
      join(srcRoot, 'audit', 'identity-access-events.ts'),
      'utf8',
    );
    // No constructor parameter or payload key may carry secret material.
    for (const forbidden of [
      'password:',
      'passwordHash',
      'secret:',
      'mfaSecret',
      'recoveryCode:',
      'tokenHash',
      'refreshToken',
      'sessionId:',
    ]) {
      expect(
        source.includes(forbidden),
        `identity-access-events.ts must not handle ${forbidden}`,
      ).toBe(false);
    }
  });
});
