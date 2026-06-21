import { describe, expect, it } from 'vitest';

import { type FileAccessSubject, FilesAccessAuthorizer } from './files-access.authorizer.js';

/**
 * T020 — PURE unit tests for the shared access decision (no HTTP/storage/DB). The
 * shared decision is the security spine and must be unit-pinned: the gate beats the
 * grant; DOWNLOAD ⊇ VIEW; cross-tenant / departed-member / revoked / lapsed-role all
 * deny with the correct reason.
 */

const authorizer = new FilesAccessAuthorizer();

const ORG = 'org-1';
const ACCT = 'acct-1';

function activeFile(
  over: Partial<{
    expiresAt: Date | null;
    retentionDueAt: Date | null;
    lifecycleState: string;
  }> = {},
) {
  return {
    organizationId: ORG,
    lifecycleState: 'ACTIVE',
    expiresAt: null,
    retentionDueAt: null,
    ...over,
  };
}

function passedVersion(scanStatus: 'PENDING' | 'PASSED' | 'FAILED' = 'PASSED') {
  return { scanStatus };
}

function userSubject(over: Partial<FileAccessSubject> = {}): FileAccessSubject {
  return {
    organizationId: ORG,
    accountId: ACCT,
    guestIdentityId: null,
    meetingRoles: ['PARTICIPANT'],
    ...over,
  };
}

function userGrant(
  capability: 'VIEW' | 'DOWNLOAD',
  over: Partial<{ revokedAt: Date | null; subjectAccountId: string | null }> = {},
) {
  return {
    subjectType: 'USER',
    subjectRole: null,
    subjectAccountId: ACCT,
    subjectGuestId: null,
    capability,
    revokedAt: null,
    ...over,
  } as const;
}

describe('FilesAccessAuthorizer.authorize (T020)', () => {
  it('ALLOWs an ACTIVE + scan-PASSED + not-expired + same-org file with a non-revoked grant ≥ capability', () => {
    const decision = authorizer.authorize({
      file: activeFile(),
      version: passedVersion(),
      subject: userSubject(),
      capability: 'VIEW',
      grants: [userGrant('VIEW')],
    });
    expect(decision).toEqual({ allow: true, denyReason: null });
  });

  it('denies scan_pending when the version is PENDING — even with a DOWNLOAD grant (the gate beats the grant)', () => {
    const decision = authorizer.authorize({
      file: activeFile(),
      version: passedVersion('PENDING'),
      subject: userSubject(),
      capability: 'VIEW',
      grants: [userGrant('DOWNLOAD')],
    });
    expect(decision).toEqual({ allow: false, denyReason: 'scan_pending' });
  });

  it('denies quarantined when the version FAILED — overriding any grant', () => {
    const decision = authorizer.authorize({
      file: activeFile(),
      version: passedVersion('FAILED'),
      subject: userSubject(),
      capability: 'VIEW',
      grants: [userGrant('DOWNLOAD')],
    });
    expect(decision).toEqual({ allow: false, denyReason: 'quarantined' });
  });

  it('denies quarantined when the FILE is QUARANTINED (overrides grant + a passed version)', () => {
    const decision = authorizer.authorize({
      file: activeFile({ lifecycleState: 'QUARANTINED' }),
      version: passedVersion('PASSED'),
      subject: userSubject(),
      capability: 'VIEW',
      grants: [userGrant('DOWNLOAD')],
    });
    expect(decision).toEqual({ allow: false, denyReason: 'quarantined' });
  });

  it('denies expired when past expiresAt or retentionDueAt', () => {
    const past = new Date(Date.now() - 1000);
    expect(
      authorizer.authorize({
        file: activeFile({ expiresAt: past }),
        version: passedVersion(),
        subject: userSubject(),
        capability: 'VIEW',
        grants: [userGrant('VIEW')],
      }),
    ).toEqual({ allow: false, denyReason: 'expired' });
    expect(
      authorizer.authorize({
        file: activeFile({ retentionDueAt: past }),
        version: passedVersion(),
        subject: userSubject(),
        capability: 'VIEW',
        grants: [userGrant('VIEW')],
      }),
    ).toEqual({ allow: false, denyReason: 'expired' });
  });

  it('denies expired when the FILE is EXPIRED_DELETED', () => {
    expect(
      authorizer.authorize({
        file: activeFile({ lifecycleState: 'EXPIRED_DELETED' }),
        version: passedVersion(),
        subject: userSubject(),
        capability: 'VIEW',
        grants: [userGrant('DOWNLOAD')],
      }),
    ).toEqual({ allow: false, denyReason: 'expired' });
  });

  it('denies not_permitted when there is no grant', () => {
    expect(
      authorizer.authorize({
        file: activeFile(),
        version: passedVersion(),
        subject: userSubject(),
        capability: 'VIEW',
        grants: [],
      }),
    ).toEqual({ allow: false, denyReason: 'not_permitted' });
  });

  it('denies not_permitted when a revoked grant is the only one', () => {
    expect(
      authorizer.authorize({
        file: activeFile(),
        version: passedVersion(),
        subject: userSubject(),
        capability: 'VIEW',
        grants: [userGrant('DOWNLOAD', { revokedAt: new Date() })],
      }),
    ).toEqual({ allow: false, denyReason: 'not_permitted' });
  });

  it('denies not_permitted when a VIEW-only grant is asked for DOWNLOAD (capability granularity)', () => {
    expect(
      authorizer.authorize({
        file: activeFile(),
        version: passedVersion(),
        subject: userSubject(),
        capability: 'DOWNLOAD',
        grants: [userGrant('VIEW')],
      }),
    ).toEqual({ allow: false, denyReason: 'not_permitted' });
  });

  it('a DOWNLOAD grant satisfies a VIEW request (DOWNLOAD ⊇ VIEW)', () => {
    expect(
      authorizer.authorize({
        file: activeFile(),
        version: passedVersion(),
        subject: userSubject(),
        capability: 'VIEW',
        grants: [userGrant('DOWNLOAD')],
      }),
    ).toEqual({ allow: true, denyReason: null });
  });

  it('denies cross_tenant when the subject org differs from the file org', () => {
    expect(
      authorizer.authorize({
        file: activeFile(),
        version: passedVersion(),
        subject: userSubject({ organizationId: 'org-other' }),
        capability: 'VIEW',
        grants: [userGrant('DOWNLOAD')],
      }),
    ).toEqual({ allow: false, denyReason: 'cross_tenant' });
  });

  it('a ROLE grant requires the subject to ACTIVELY hold the role (a departed/lapsed role denies)', () => {
    const roleGrant = {
      subjectType: 'ROLE',
      subjectRole: 'HOST',
      subjectAccountId: null,
      subjectGuestId: null,
      capability: 'VIEW',
      revokedAt: null,
    } as const;
    // Holds HOST → allowed.
    expect(
      authorizer.authorize({
        file: activeFile(),
        version: passedVersion(),
        subject: userSubject({ meetingRoles: ['HOST'] }),
        capability: 'VIEW',
        grants: [roleGrant],
      }),
    ).toEqual({ allow: true, denyReason: null });
    // No longer holds HOST → denied.
    expect(
      authorizer.authorize({
        file: activeFile(),
        version: passedVersion(),
        subject: userSubject({ meetingRoles: ['PARTICIPANT'] }),
        capability: 'VIEW',
        grants: [roleGrant],
      }),
    ).toEqual({ allow: false, denyReason: 'not_permitted' });
  });

  it('a departed-member USER grant (subject no longer resolvable) denies not_permitted', () => {
    // The subject has no accountId match for the grant (membership removed → not loaded).
    expect(
      authorizer.authorize({
        file: activeFile(),
        version: passedVersion(),
        subject: userSubject({ accountId: 'someone-else' }),
        capability: 'VIEW',
        grants: [userGrant('DOWNLOAD')],
      }),
    ).toEqual({ allow: false, denyReason: 'not_permitted' });
  });
});
