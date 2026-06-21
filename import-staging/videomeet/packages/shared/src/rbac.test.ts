/**
 * T013 — matrix-encoding test: asserts every FR-017 row×role cell against
 * ROLE_PERMISSIONS (✓ = present, blank = absent), that AUDITOR holds zero
 * mutating permissions (FR-014), and that PRIVILEGED_PERMISSIONS covers
 * exactly the Owner/Admin-only rows (FR-028).
 */
import { describe, expect, it } from 'vitest';
import {
  MUTATING_PERMISSIONS,
  ORG_ROLES,
  PERMISSIONS,
  PRIVILEGED_PERMISSIONS,
  ROLE_PERMISSIONS,
  roleHasPermission,
  type OrgRole,
  type Permission,
} from './rbac.js';

/**
 * The FR-017 table, transcribed row by row from spec.md. Keys are
 * permissions; values are the roles whose cell is ✓.
 */
const EXPECTED_MATRIX: Record<Permission, readonly OrgRole[]> = {
  // View organization profile & settings
  'org:settings:read': ['OWNER', 'ADMIN', 'HOST', 'ASSISTANT', 'AUDITOR'],
  // Edit organization profile & settings
  'org:settings:update': ['OWNER', 'ADMIN'],
  // Manage billing (details in feature 015)
  'billing:manage': ['OWNER'],
  // View member directory (names, roles, status)
  'member:read': ['OWNER', 'ADMIN', 'HOST', 'ASSISTANT', 'AUDITOR'],
  // Invite member — any role incl. Owner/Admin
  'invitation:create:privileged': ['OWNER'],
  // Invite member — Host/Assistant/Participant/Auditor
  'invitation:create': ['OWNER', 'ADMIN'],
  // Change member role — grant/revoke Owner or Admin
  'member:role:update:privileged': ['OWNER'],
  // Change member role — non-privileged roles
  'member:role:update': ['OWNER', 'ADMIN'],
  // Revoke membership — Owner/Admin members
  'member:revoke:privileged': ['OWNER'],
  // Revoke membership — non-privileged members
  'member:revoke': ['OWNER', 'ADMIN'],
  // View invitation history & statuses
  'invitation:read': ['OWNER', 'ADMIN', 'AUDITOR'],
  // Revoke a pending invitation
  'invitation:revoke': ['OWNER', 'ADMIN'],
  // Configure domain restrictions
  'org:domains:manage': ['OWNER', 'ADMIN'],
  // View identity/access audit events (org-wide)
  'audit:read': ['OWNER', 'ADMIN', 'AUDITOR'],
  // Issue & revoke guest join authorizations ("own" for HOST — query-level)
  'guest_authorization:create': ['OWNER', 'ADMIN', 'HOST'],
  'guest_authorization:revoke': ['OWNER', 'ADMIN', 'HOST'],
  // View guest identities & attribution records ("own" for HOST)
  'guest_identity:read': ['OWNER', 'ADMIN', 'HOST', 'AUDITOR'],
  // Reset another member's MFA / force password reset (Admin: non-privileged
  // targets only — target restriction enforced in the service layer)
  'member:mfa:reset': ['OWNER', 'ADMIN'],
  'member:password:force-reset': ['OWNER', 'ADMIN'],
  // Feature 002 — meetings & scheduling (R5). HOST/ASSISTANT scope (own /
  // delegated) is a query-and-service concern, never a guard concern.
  'meeting:create': ['OWNER', 'ADMIN', 'HOST', 'ASSISTANT'],
  'meeting:read': ['OWNER', 'ADMIN', 'HOST', 'ASSISTANT', 'AUDITOR'],
  'meeting:read:any': ['OWNER', 'ADMIN', 'AUDITOR'],
  'meeting:update': ['OWNER', 'ADMIN', 'HOST', 'ASSISTANT'],
  'meeting:cancel': ['OWNER', 'ADMIN', 'HOST', 'ASSISTANT'],
  'meeting:delegate:manage': ['OWNER', 'ADMIN'],
  'meeting:schedule:delegated': ['ASSISTANT'],
  // Feature 003 — lobby & admission (R5/FR-031). HOST own-scope and the
  // ASSISTANT live-grant requirement are service-layer gates, not guard cells.
  'lobby:read': ['OWNER', 'ADMIN', 'HOST', 'ASSISTANT'],
  'lobby:admit': ['OWNER', 'ADMIN', 'HOST', 'ASSISTANT'],
  'lobby:lock': ['OWNER', 'ADMIN', 'HOST'],
  'lobby:policy:manage': ['OWNER', 'ADMIN', 'HOST'],
  // Feature 004 — audio/video session (R5). HOST own-scope is a service-layer
  // gate, not a guard cell. Feature 027 — `session:moderate` is the staff abuse-report
  // review gate: Owner/Admin org-wide + Host own-scope (the attendance:manage shape).
  'session:read': ['OWNER', 'ADMIN', 'HOST'],
  'session:moderate': ['OWNER', 'ADMIN', 'HOST'],
  // Feature 006 — chat & message history (FR-022). The compliance export is a
  // READ, mapped to the compliance roles (mirrors audit:read); the AUDITOR holds
  // it and stays read-only.
  'chat:export': ['OWNER', 'ADMIN', 'AUDITOR'],
  // Feature 008 — recording & playback (FR-014). The recording library /
  // access-log / integrity-verify read is mapped to the compliance roles; the
  // AUDITOR holds it read-only.
  'recording:read': ['OWNER', 'ADMIN', 'AUDITOR'],
  // Feature 010 — files & document workflow (FR-014). The file library /
  // access-log read is mapped to the compliance roles; the AUDITOR holds it
  // read-only.
  'file:read': ['OWNER', 'ADMIN', 'AUDITOR'],
  // Feature 011 — niche workflow templates (C7). template:read (catalog read) is
  // mapped to the compliance roles; the AUDITOR holds it read-only. template:manage
  // (clone/edit/archive) is Owner/Admin only (least privilege). Selecting a template
  // follows meeting-creation rights (meeting:create), not template:read.
  'template:read': ['OWNER', 'ADMIN', 'AUDITOR'],
  'template:manage': ['OWNER', 'ADMIN'],
  // Feature 012 — consent, notices & acknowledgments. consent:read (catalog /
  // acceptances read) is mapped to the compliance roles; the AUDITOR holds it
  // read-only. consent:manage (author/version/retire / on-behalf withdrawal /
  // erasure) is Owner/Admin only (least privilege + MFA-gated).
  'consent:read': ['OWNER', 'ADMIN', 'AUDITOR'],
  'consent:manage': ['OWNER', 'ADMIN'],
  // Feature 013 — attendance & participation tracking. attendance:read (report /
  // export / certificate list) is mapped to the compliance roles AND the Host
  // (own-scope at the service layer); the AUDITOR holds it read-only. attendance:manage
  // (finalize / override / issue / revoke) is Owner/Admin + Host (own-scope) — NOT the
  // Auditor (read-only). Host own-scope is a service-layer gate, not a guard cell.
  'attendance:read': ['OWNER', 'ADMIN', 'HOST', 'AUDITOR'],
  'attendance:manage': ['OWNER', 'ADMIN', 'HOST'],
  // Feature 014 — admin console (org settings, retention, legal hold, diagnostics).
  // retention:read / diagnostics:read / compliance:read are READS mapped to the
  // compliance roles (mirrors audit:read); the AUDITOR holds them read-only.
  // retention:manage / legalhold:manage are Owner/Admin-only mutating + privileged
  // (MFA-gated, like consent:manage) — NOT the Auditor (read-only, SC-012).
  'retention:read': ['OWNER', 'ADMIN', 'AUDITOR'],
  'retention:manage': ['OWNER', 'ADMIN'],
  'legalhold:manage': ['OWNER', 'ADMIN'],
  'diagnostics:read': ['OWNER', 'ADMIN', 'AUDITOR'],
  'compliance:read': ['OWNER', 'ADMIN', 'AUDITOR'],
  // Feature 015 — billing & subscriptions. billing:read is a READ mapped to the
  // compliance roles (mirrors audit:read); the AUDITOR holds it read-only. billing:manage
  // (already above) is Owner-only mutating + privileged — NOT the Auditor (SC-011).
  'billing:read': ['OWNER', 'ADMIN', 'AUDITOR'],
  // Feature 016 — notifications. notification:read is a READ mapped to the compliance
  // roles (mirrors audit:read); the AUDITOR holds it read-only. notification:manage
  // (template/lead-time authoring) is Owner/Admin-only mutating + privileged (MFA-gated).
  'notification:read': ['OWNER', 'ADMIN', 'AUDITOR'],
  'notification:manage': ['OWNER', 'ADMIN'],
  // Feature 017 — branding & white-labeling. branding:read (GET + preview) is a READ
  // mapped to the compliance roles (mirrors audit:read); the AUDITOR holds it read-only.
  // branding:manage (PUT + logo upload) is Owner/Admin-only mutating + privileged
  // (MFA-gated, like notification:manage) — NOT the Auditor (read-only, FR-020).
  'branding:read': ['OWNER', 'ADMIN', 'AUDITOR'],
  'branding:manage': ['OWNER', 'ADMIN'],
  // Feature 018 — analytics & reporting. analytics:read is the read gate for every analytics
  // surface; Owner/Admin/Auditor read org-wide; HOST holds it own-scoped (a query-level filter
  // at the data-access layer, the attendance:read precedent). Revenue reuses billing:read (no
  // new permission). analytics:read is non-mutating (the Auditor read-only invariant).
  'analytics:read': ['OWNER', 'ADMIN', 'HOST', 'AUDITOR'],
  // Feature 019 — integrations. integration:read (credentials/webhooks/deliveries/calendar
  // list + delivery-log views) is mapped to the compliance roles (mirrors audit:read); the
  // AUDITOR holds it read-only. integration:manage (issue/scope/rotate/revoke a credential,
  // register/change/delete a subscription, replay a delivery, connect/disconnect a calendar)
  // is Owner/Admin-only mutating + privileged (MFA-gated) — NOT the Auditor (read-only,
  // SC-012). An AUDITOR-mapped machine credential inherits read-only automatically.
  'integration:read': ['OWNER', 'ADMIN', 'AUDITOR'],
  'integration:manage': ['OWNER', 'ADMIN'],
  // Feature 039 — vertical interop exports + data import. interop:read (list/get export+import
  // jobs, the per-row dry-run report, download a produced artifact) is mapped to the compliance
  // roles (mirrors integration:read / audit:read); the AUDITOR holds it read-only. interop:manage
  // (request an export, run a dry-run, apply an import) is Owner/Admin-only mutating + privileged
  // (MFA-gated, like integration:manage) — NOT the Auditor (read-only). A machine credential mapped
  // to Owner/Admin inherits interop:* automatically.
  'interop:read': ['OWNER', 'ADMIN', 'AUDITOR'],
  'interop:manage': ['OWNER', 'ADMIN'],
  // Feature 022 — personal-data breach notification (DPDP s.8(6)). breach:read (the
  // breach-incident register + one incident's evidence ledger) is mapped to the compliance
  // roles (mirrors audit:read); the AUDITOR holds it read-only. breach:manage (file/assess/
  // notify/close) is Owner/Admin-only mutating + privileged (MFA-gated) — NOT the Auditor
  // (read-only).
  'breach:read': ['OWNER', 'ADMIN', 'AUDITOR'],
  'breach:manage': ['OWNER', 'ADMIN'],
  // Feature 026 — versioned legal agreements + Trust Center. legal:read (the agreement
  // catalog + a single agreement + its acceptance evidence list/export) is mapped to the
  // compliance roles (mirrors audit:read); the AUDITOR holds it read-only. legal:manage
  // (author/version/retire/accept) is Owner/Admin-only mutating + privileged (MFA-gated) —
  // NOT the Auditor (read-only).
  'legal:read': ['OWNER', 'ADMIN', 'AUDITOR'],
  'legal:manage': ['OWNER', 'ADMIN'],
  // Feature 034 — public booking + client payment collection. booking:read (bookable pages /
  // bookings / waitlist) is mapped to the compliance roles AND the Host (own-scope at the
  // service layer); the AUDITOR holds it read-only. booking:manage (publish / open-close /
  // no-show / late-cancel / promote) is Owner/Admin + Host (own-scope) — NOT the Auditor
  // (read-only). Host own-scope is a service-layer gate, not a guard cell. Mirrors
  // attendance:read/manage EXACTLY.
  'booking:read': ['OWNER', 'ADMIN', 'HOST', 'AUDITOR'],
  'booking:manage': ['OWNER', 'ADMIN', 'HOST'],
  // Feature 036 — tele-law matter / case management. matter:read (the matters catalog + a
  // matter's links / exhibits / §65B certifications) is mapped to the compliance roles (mirrors
  // audit:read); the AUDITOR holds it read-only. matter:manage (create/update/close, link/unlink,
  // introduce exhibit, certify recording, bulk legal-hold) is Owner/Admin-only mutating +
  // privileged (MFA-gated, like legalhold:manage / consent:manage) — NOT the Auditor (read-only,
  // US5/FR-009).
  'matter:read': ['OWNER', 'ADMIN', 'AUDITOR'],
  'matter:manage': ['OWNER', 'ADMIN'],
  // Feature 037 — EDUCATION courses, cohorts & enrollment. course:read (courses / cohorts /
  // rosters / completions) is mapped to the compliance roles AND the Host (own-scope at the
  // service layer); the AUDITOR holds it read-only. course:manage (create/publish, cohort/session,
  // enroll/withdraw, completion:finalize, certificates:issue) is Owner/Admin + Host (own-scope) —
  // NOT the Auditor (read-only). Host own-scope is a service-layer gate, not a guard cell. Mirrors
  // attendance:read/manage EXACTLY.
  'course:read': ['OWNER', 'ADMIN', 'HOST', 'AUDITOR'],
  'course:manage': ['OWNER', 'ADMIN', 'HOST'],
  // Feature 038 — in-session engagement. engagement:manage is the host-side session-engagement
  // gate: Owner/Admin org-wide + Host own-scope (the session:moderate / attendance:manage shape).
  // The LIVE host open/close/answer/dismiss + the participant vote/ask/upvote/react run on the
  // @Public session-token path (NO permission); this gate covers the staff post-session read. NOT
  // the Auditor (read-only) and NOT the Assistant/Participant. Host own-scope is a service-layer
  // gate, not a guard cell.
  'engagement:manage': ['OWNER', 'ADMIN', 'HOST'],
};

describe('ROLE_PERMISSIONS — FR-017 matrix encoding', () => {
  it('matches every ✓ cell of the FR-017 matrix', () => {
    for (const permission of PERMISSIONS) {
      for (const role of ORG_ROLES) {
        const expected = EXPECTED_MATRIX[permission].includes(role);
        expect(
          roleHasPermission(role, permission),
          `${role} × ${permission} should be ${expected ? '✓' : 'denied'}`,
        ).toBe(expected);
      }
    }
  });

  it('grants no permission that is not in the FR-017 matrix (default-deny)', () => {
    for (const role of ORG_ROLES) {
      for (const permission of ROLE_PERMISSIONS[role]) {
        expect(
          EXPECTED_MATRIX[permission].includes(role),
          `${role} holds ${permission} which the matrix does not grant`,
        ).toBe(true);
      }
    }
  });

  it('AUDITOR holds zero mutating permissions (FR-014)', () => {
    const auditor = ROLE_PERMISSIONS.AUDITOR;
    for (const permission of auditor) {
      expect(
        MUTATING_PERMISSIONS.has(permission),
        `AUDITOR must not hold mutating permission ${permission}`,
      ).toBe(false);
    }
  });

  it('PARTICIPANT holds no org-level permission (own profile only)', () => {
    expect(ROLE_PERMISSIONS.PARTICIPANT.size).toBe(0);
  });

  it('PRIVILEGED_PERMISSIONS covers exactly the Owner/Admin-only rows (FR-028)', () => {
    const ownerAdminOnly = PERMISSIONS.filter((permission) => {
      const grantedTo = EXPECTED_MATRIX[permission];
      // A reserved permission granted to NO role (e.g. session:moderate) is not a
      // privileged row — exclude the vacuous case.
      if (grantedTo.length === 0) return false;
      return grantedTo.every((role) => role === 'OWNER' || role === 'ADMIN');
    });
    expect([...PRIVILEGED_PERMISSIONS].sort()).toEqual(ownerAdminOnly.sort());
  });

  it('every privileged permission is held only by OWNER/ADMIN', () => {
    for (const permission of PRIVILEGED_PERMISSIONS) {
      for (const role of ORG_ROLES) {
        if (role === 'OWNER' || role === 'ADMIN') continue;
        expect(
          roleHasPermission(role, permission),
          `${role} must not hold privileged ${permission}`,
        ).toBe(false);
      }
    }
  });
});

describe('Meeting permissions (feature 002, R5)', () => {
  it('ASSISTANT holds the write permissions (delegation is the service gate)', () => {
    for (const p of [
      'meeting:create',
      'meeting:update',
      'meeting:cancel',
      'meeting:read',
      'meeting:schedule:delegated',
    ] as const) {
      expect(roleHasPermission('ASSISTANT', p)).toBe(true);
    }
  });

  it('AUDITOR is read-only — read perms, zero mutating meeting perms', () => {
    expect(roleHasPermission('AUDITOR', 'meeting:read')).toBe(true);
    expect(roleHasPermission('AUDITOR', 'meeting:read:any')).toBe(true);
    for (const p of [
      'meeting:create',
      'meeting:update',
      'meeting:cancel',
      'meeting:delegate:manage',
    ] as const) {
      expect(roleHasPermission('AUDITOR', p)).toBe(false);
    }
  });

  it('PARTICIPANT holds no meeting permission', () => {
    for (const p of [
      'meeting:create',
      'meeting:read',
      'meeting:update',
      'meeting:cancel',
    ] as const) {
      expect(roleHasPermission('PARTICIPANT', p)).toBe(false);
    }
  });

  it('mutating meeting permissions are registered MUTATING; delegate is PRIVILEGED', () => {
    for (const p of [
      'meeting:create',
      'meeting:update',
      'meeting:cancel',
      'meeting:delegate:manage',
    ] as const) {
      expect(
        MUTATING_PERMISSIONS.has(p),
        `${p} should be a mutating permission`,
      ).toBe(true);
    }
    expect(PRIVILEGED_PERMISSIONS.has('meeting:delegate:manage')).toBe(true);
  });
});

describe('Lobby permissions (feature 003, R5/FR-031)', () => {
  it('OWNER/ADMIN/HOST hold all four lobby permissions', () => {
    for (const role of ['OWNER', 'ADMIN', 'HOST'] as const) {
      for (const p of [
        'lobby:read',
        'lobby:admit',
        'lobby:lock',
        'lobby:policy:manage',
      ] as const) {
        expect(roleHasPermission(role, p)).toBe(true);
      }
    }
  });

  it('ASSISTANT holds exactly lobby:read + lobby:admit (grant-gated at service)', () => {
    expect(roleHasPermission('ASSISTANT', 'lobby:read')).toBe(true);
    expect(roleHasPermission('ASSISTANT', 'lobby:admit')).toBe(true);
    expect(roleHasPermission('ASSISTANT', 'lobby:lock')).toBe(false);
    expect(roleHasPermission('ASSISTANT', 'lobby:policy:manage')).toBe(false);
  });

  it('PARTICIPANT and AUDITOR hold ZERO of the four lobby permissions', () => {
    for (const role of ['PARTICIPANT', 'AUDITOR'] as const) {
      for (const p of [
        'lobby:read',
        'lobby:admit',
        'lobby:lock',
        'lobby:policy:manage',
      ] as const) {
        expect(roleHasPermission(role, p)).toBe(false);
      }
    }
  });

  it('the three mutating lobby permissions are MUTATING; none are PRIVILEGED', () => {
    for (const p of ['lobby:admit', 'lobby:lock', 'lobby:policy:manage'] as const) {
      expect(MUTATING_PERMISSIONS.has(p)).toBe(true);
    }
    for (const p of [
      'lobby:read',
      'lobby:admit',
      'lobby:lock',
      'lobby:policy:manage',
    ] as const) {
      expect(PRIVILEGED_PERMISSIONS.has(p)).toBe(false);
    }
  });
});

describe('Session permissions (feature 004, R5)', () => {
  it('OWNER/ADMIN and HOST hold session:read (staff observation)', () => {
    for (const role of ['OWNER', 'ADMIN', 'HOST'] as const) {
      expect(roleHasPermission(role, 'session:read')).toBe(true);
    }
  });

  it('PARTICIPANT, ASSISTANT, and AUDITOR hold ZERO session:* permissions', () => {
    for (const role of ['PARTICIPANT', 'ASSISTANT', 'AUDITOR'] as const) {
      expect(roleHasPermission(role, 'session:read')).toBe(false);
      expect(roleHasPermission(role, 'session:moderate')).toBe(false);
    }
  });

  it('session:read is NOT privileged (no MFA step-up, like lobby:read)', () => {
    expect(PRIVILEGED_PERMISSIONS.has('session:read')).toBe(false);
  });

  it('session:moderate (feature 027 abuse review) is held by {OWNER, ADMIN, HOST} — Host own-scope', () => {
    for (const role of ['OWNER', 'ADMIN', 'HOST'] as const) {
      expect(roleHasPermission(role, 'session:moderate')).toBe(true);
    }
    for (const role of ['ASSISTANT', 'PARTICIPANT', 'AUDITOR'] as const) {
      expect(roleHasPermission(role, 'session:moderate')).toBe(false);
    }
  });

  it('session:moderate is MUTATING but NOT PRIVILEGED (Host holds it own-scope, the attendance:manage precedent)', () => {
    expect(MUTATING_PERMISSIONS.has('session:moderate')).toBe(true);
    expect(PRIVILEGED_PERMISSIONS.has('session:moderate')).toBe(false);
    // The Auditor read-only invariant still holds (the Auditor does NOT hold it).
    for (const permission of ROLE_PERMISSIONS.AUDITOR) {
      expect(MUTATING_PERMISSIONS.has(permission)).toBe(false);
    }
  });
});

describe('Chat permissions (feature 006, FR-022)', () => {
  it('chat:export is present in PERMISSIONS', () => {
    expect(PERMISSIONS).toContain('chat:export');
  });

  it('chat:export is held by exactly {OWNER, ADMIN, AUDITOR} — default-deny', () => {
    for (const role of ['OWNER', 'ADMIN', 'AUDITOR'] as const) {
      expect(roleHasPermission(role, 'chat:export')).toBe(true);
    }
    for (const role of ['HOST', 'ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'chat:export')).toBe(false);
    }
  });

  it('chat:export is a READ — absent from MUTATING and PRIVILEGED (AUDITOR stays read-only)', () => {
    expect(MUTATING_PERMISSIONS.has('chat:export')).toBe(false);
    expect(PRIVILEGED_PERMISSIONS.has('chat:export')).toBe(false);
    // The existing AUDITOR ∩ MUTATING_PERMISSIONS = ∅ invariant still holds.
    for (const permission of ROLE_PERMISSIONS.AUDITOR) {
      expect(MUTATING_PERMISSIONS.has(permission)).toBe(false);
    }
  });
});

describe('Recording permissions (feature 008, FR-014)', () => {
  it('recording:read is present in PERMISSIONS', () => {
    expect(PERMISSIONS).toContain('recording:read');
  });

  it('recording:read is held by exactly {OWNER, ADMIN, AUDITOR} — default-deny', () => {
    for (const role of ['OWNER', 'ADMIN', 'AUDITOR'] as const) {
      expect(roleHasPermission(role, 'recording:read')).toBe(true);
    }
    for (const role of ['HOST', 'ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'recording:read')).toBe(false);
    }
  });

  it('recording:read is a READ — absent from MUTATING and PRIVILEGED (AUDITOR stays read-only)', () => {
    expect(MUTATING_PERMISSIONS.has('recording:read')).toBe(false);
    expect(PRIVILEGED_PERMISSIONS.has('recording:read')).toBe(false);
    for (const permission of ROLE_PERMISSIONS.AUDITOR) {
      expect(MUTATING_PERMISSIONS.has(permission)).toBe(false);
    }
  });
});

describe('File permissions (feature 010, FR-014)', () => {
  it('file:read is present in PERMISSIONS', () => {
    expect(PERMISSIONS).toContain('file:read');
  });

  it('file:read is held by exactly {OWNER, ADMIN, AUDITOR} — default-deny', () => {
    for (const role of ['OWNER', 'ADMIN', 'AUDITOR'] as const) {
      expect(roleHasPermission(role, 'file:read')).toBe(true);
    }
    for (const role of ['HOST', 'ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'file:read')).toBe(false);
    }
  });

  it('file:read is a READ — absent from MUTATING and PRIVILEGED (AUDITOR stays read-only)', () => {
    expect(MUTATING_PERMISSIONS.has('file:read')).toBe(false);
    expect(PRIVILEGED_PERMISSIONS.has('file:read')).toBe(false);
  });
});

describe('Template permissions (feature 011, C7)', () => {
  it('template:read + template:manage are present in PERMISSIONS', () => {
    expect(PERMISSIONS).toContain('template:read');
    expect(PERMISSIONS).toContain('template:manage');
  });

  it('template:read is held by {OWNER, ADMIN, AUDITOR} but NOT Host/Participant/Assistant', () => {
    for (const role of ['OWNER', 'ADMIN', 'AUDITOR'] as const) {
      expect(roleHasPermission(role, 'template:read')).toBe(true);
    }
    for (const role of ['HOST', 'ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'template:read')).toBe(false);
    }
  });

  it('template:read is a READ — absent from MUTATING (AUDITOR stays read-only)', () => {
    expect(MUTATING_PERMISSIONS.has('template:read')).toBe(false);
    expect(PRIVILEGED_PERMISSIONS.has('template:read')).toBe(false);
    for (const permission of ROLE_PERMISSIONS.AUDITOR) {
      expect(MUTATING_PERMISSIONS.has(permission)).toBe(false);
    }
  });

  it('template:manage is held by {OWNER, ADMIN} only (least privilege) — NOT Auditor/Host', () => {
    for (const role of ['OWNER', 'ADMIN'] as const) {
      expect(roleHasPermission(role, 'template:manage')).toBe(true);
    }
    for (const role of ['AUDITOR', 'HOST', 'ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'template:manage')).toBe(false);
    }
  });

  it('template:manage is a MUTATING permission', () => {
    expect(MUTATING_PERMISSIONS.has('template:manage')).toBe(true);
  });
});

describe('Consent permissions (feature 012, contracts/policies-admin.md)', () => {
  it('consent:read + consent:manage are present in PERMISSIONS', () => {
    expect(PERMISSIONS).toContain('consent:read');
    expect(PERMISSIONS).toContain('consent:manage');
  });

  it('consent:read is held by {OWNER, ADMIN, AUDITOR} but NOT Host/Participant/Assistant', () => {
    for (const role of ['OWNER', 'ADMIN', 'AUDITOR'] as const) {
      expect(roleHasPermission(role, 'consent:read')).toBe(true);
    }
    for (const role of ['HOST', 'ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'consent:read')).toBe(false);
    }
  });

  it('consent:read is a READ — absent from MUTATING (AUDITOR stays read-only, SC-007)', () => {
    expect(MUTATING_PERMISSIONS.has('consent:read')).toBe(false);
    expect(PRIVILEGED_PERMISSIONS.has('consent:read')).toBe(false);
    for (const permission of ROLE_PERMISSIONS.AUDITOR) {
      expect(MUTATING_PERMISSIONS.has(permission)).toBe(false);
    }
  });

  it('consent:manage is held by {OWNER, ADMIN} only (least privilege) — NOT Auditor/Host', () => {
    for (const role of ['OWNER', 'ADMIN'] as const) {
      expect(roleHasPermission(role, 'consent:manage')).toBe(true);
    }
    for (const role of ['AUDITOR', 'HOST', 'ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'consent:manage')).toBe(false);
    }
  });

  it('consent:manage is MUTATING + PRIVILEGED (Owner/Admin org mutation, MFA-gated)', () => {
    expect(MUTATING_PERMISSIONS.has('consent:manage')).toBe(true);
    expect(PRIVILEGED_PERMISSIONS.has('consent:manage')).toBe(true);
  });
});

describe('Attendance permissions (feature 013, contracts/README.md)', () => {
  it('attendance:read + attendance:manage are present in PERMISSIONS', () => {
    expect(PERMISSIONS).toContain('attendance:read');
    expect(PERMISSIONS).toContain('attendance:manage');
  });

  it('attendance:read is held by {OWNER, ADMIN, HOST, AUDITOR} but NOT Participant/Assistant', () => {
    for (const role of ['OWNER', 'ADMIN', 'HOST', 'AUDITOR'] as const) {
      expect(roleHasPermission(role, 'attendance:read')).toBe(true);
    }
    for (const role of ['ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'attendance:read')).toBe(false);
    }
  });

  it('attendance:read is a READ — absent from MUTATING (AUDITOR stays read-only, SC-014)', () => {
    expect(MUTATING_PERMISSIONS.has('attendance:read')).toBe(false);
    expect(PRIVILEGED_PERMISSIONS.has('attendance:read')).toBe(false);
    for (const permission of ROLE_PERMISSIONS.AUDITOR) {
      expect(MUTATING_PERMISSIONS.has(permission)).toBe(false);
    }
  });

  it('attendance:manage is held by {OWNER, ADMIN, HOST} (Host own-scope) — NOT Auditor', () => {
    for (const role of ['OWNER', 'ADMIN', 'HOST'] as const) {
      expect(roleHasPermission(role, 'attendance:manage')).toBe(true);
    }
    for (const role of ['AUDITOR', 'ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'attendance:manage')).toBe(false);
    }
  });

  it('attendance:manage is MUTATING but NOT PRIVILEGED (Host holds it own-scope, the lobby:admit precedent)', () => {
    expect(MUTATING_PERMISSIONS.has('attendance:manage')).toBe(true);
    expect(PRIVILEGED_PERMISSIONS.has('attendance:manage')).toBe(false);
  });
});

describe('Booking permissions (feature 034 — public booking + client payment collection)', () => {
  it('booking:read + booking:manage are present in PERMISSIONS', () => {
    expect(PERMISSIONS).toContain('booking:read');
    expect(PERMISSIONS).toContain('booking:manage');
  });

  it('booking:read is held by {OWNER, ADMIN, HOST, AUDITOR} but NOT Participant/Assistant', () => {
    for (const role of ['OWNER', 'ADMIN', 'HOST', 'AUDITOR'] as const) {
      expect(roleHasPermission(role, 'booking:read')).toBe(true);
    }
    for (const role of ['ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'booking:read')).toBe(false);
    }
  });

  it('booking:read is a READ — absent from MUTATING (AUDITOR stays read-only, FR-004)', () => {
    expect(MUTATING_PERMISSIONS.has('booking:read')).toBe(false);
    expect(PRIVILEGED_PERMISSIONS.has('booking:read')).toBe(false);
    for (const permission of ROLE_PERMISSIONS.AUDITOR) {
      expect(MUTATING_PERMISSIONS.has(permission)).toBe(false);
    }
  });

  it('booking:manage is held by {OWNER, ADMIN, HOST} (Host own-scope) — NOT Auditor', () => {
    for (const role of ['OWNER', 'ADMIN', 'HOST'] as const) {
      expect(roleHasPermission(role, 'booking:manage')).toBe(true);
    }
    for (const role of ['AUDITOR', 'ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'booking:manage')).toBe(false);
    }
  });

  it('booking:manage is MUTATING but NOT PRIVILEGED (Host holds it own-scope, the attendance:manage precedent)', () => {
    expect(MUTATING_PERMISSIONS.has('booking:manage')).toBe(true);
    expect(PRIVILEGED_PERMISSIONS.has('booking:manage')).toBe(false);
  });
});

describe('Course permissions (feature 037 — EDUCATION courses, cohorts & enrollment)', () => {
  it('course:read + course:manage are present in PERMISSIONS', () => {
    expect(PERMISSIONS).toContain('course:read');
    expect(PERMISSIONS).toContain('course:manage');
  });

  it('course:read is held by {OWNER, ADMIN, HOST, AUDITOR} but NOT Participant/Assistant', () => {
    for (const role of ['OWNER', 'ADMIN', 'HOST', 'AUDITOR'] as const) {
      expect(roleHasPermission(role, 'course:read')).toBe(true);
    }
    for (const role of ['ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'course:read')).toBe(false);
    }
  });

  it('course:read is a READ — absent from MUTATING (AUDITOR stays read-only, FR-008)', () => {
    expect(MUTATING_PERMISSIONS.has('course:read')).toBe(false);
    expect(PRIVILEGED_PERMISSIONS.has('course:read')).toBe(false);
    for (const permission of ROLE_PERMISSIONS.AUDITOR) {
      expect(MUTATING_PERMISSIONS.has(permission)).toBe(false);
    }
  });

  it('course:manage is held by {OWNER, ADMIN, HOST} (Host own-scope) — NOT Auditor', () => {
    for (const role of ['OWNER', 'ADMIN', 'HOST'] as const) {
      expect(roleHasPermission(role, 'course:manage')).toBe(true);
    }
    for (const role of ['AUDITOR', 'ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'course:manage')).toBe(false);
    }
  });

  it('course:manage is MUTATING but NOT PRIVILEGED (Host holds it own-scope, the attendance:manage precedent)', () => {
    expect(MUTATING_PERMISSIONS.has('course:manage')).toBe(true);
    expect(PRIVILEGED_PERMISSIONS.has('course:manage')).toBe(false);
  });
});

describe('Engagement permissions (feature 038 — in-session polls/quizzes, Q&A, reactions)', () => {
  it('engagement:manage is present in PERMISSIONS', () => {
    expect(PERMISSIONS).toContain('engagement:manage');
  });

  it('engagement:manage is held by {OWNER, ADMIN, HOST} (Host own-scope) — NOT Auditor/Assistant/Participant', () => {
    for (const role of ['OWNER', 'ADMIN', 'HOST'] as const) {
      expect(roleHasPermission(role, 'engagement:manage')).toBe(true);
    }
    for (const role of ['AUDITOR', 'ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'engagement:manage')).toBe(false);
    }
  });

  it('engagement:manage is MUTATING but NOT PRIVILEGED (Host holds it own-scope, the session:moderate / attendance:manage precedent)', () => {
    expect(MUTATING_PERMISSIONS.has('engagement:manage')).toBe(true);
    expect(PRIVILEGED_PERMISSIONS.has('engagement:manage')).toBe(false);
    // The Auditor read-only invariant still holds (the Auditor does NOT hold it).
    for (const permission of ROLE_PERMISSIONS.AUDITOR) {
      expect(MUTATING_PERMISSIONS.has(permission)).toBe(false);
    }
  });
});

describe('Admin-console permissions (feature 014, contracts/README.md)', () => {
  it('the five admin permissions are present in PERMISSIONS', () => {
    for (const p of [
      'retention:read',
      'retention:manage',
      'legalhold:manage',
      'diagnostics:read',
      'compliance:read',
    ] as const) {
      expect(PERMISSIONS).toContain(p);
    }
  });

  it('the three READ permissions are held by {OWNER, ADMIN, AUDITOR} — default-deny', () => {
    for (const p of ['retention:read', 'diagnostics:read', 'compliance:read'] as const) {
      for (const role of ['OWNER', 'ADMIN', 'AUDITOR'] as const) {
        expect(roleHasPermission(role, p)).toBe(true);
      }
      for (const role of ['HOST', 'ASSISTANT', 'PARTICIPANT'] as const) {
        expect(roleHasPermission(role, p)).toBe(false);
      }
    }
  });

  it('the three READ permissions are absent from MUTATING/PRIVILEGED (AUDITOR stays read-only, SC-012)', () => {
    for (const p of ['retention:read', 'diagnostics:read', 'compliance:read'] as const) {
      expect(MUTATING_PERMISSIONS.has(p)).toBe(false);
      expect(PRIVILEGED_PERMISSIONS.has(p)).toBe(false);
    }
    for (const permission of ROLE_PERMISSIONS.AUDITOR) {
      expect(MUTATING_PERMISSIONS.has(permission)).toBe(false);
    }
  });

  it('retention:manage + legalhold:manage are held by {OWNER, ADMIN} only — NOT Auditor/Host', () => {
    for (const p of ['retention:manage', 'legalhold:manage'] as const) {
      for (const role of ['OWNER', 'ADMIN'] as const) {
        expect(roleHasPermission(role, p)).toBe(true);
      }
      for (const role of ['AUDITOR', 'HOST', 'ASSISTANT', 'PARTICIPANT'] as const) {
        expect(roleHasPermission(role, p)).toBe(false);
      }
    }
  });

  it('retention:manage + legalhold:manage are MUTATING + PRIVILEGED (Owner/Admin org mutation, MFA-gated)', () => {
    for (const p of ['retention:manage', 'legalhold:manage'] as const) {
      expect(MUTATING_PERMISSIONS.has(p)).toBe(true);
      expect(PRIVILEGED_PERMISSIONS.has(p)).toBe(true);
    }
  });
});

describe('Billing permissions (feature 015, contracts/README.md)', () => {
  it('billing:read + billing:manage are present in PERMISSIONS', () => {
    expect(PERMISSIONS).toContain('billing:read');
    expect(PERMISSIONS).toContain('billing:manage');
  });

  it('billing:read is held by {OWNER, ADMIN, AUDITOR} but NOT Host/Participant/Assistant', () => {
    for (const role of ['OWNER', 'ADMIN', 'AUDITOR'] as const) {
      expect(roleHasPermission(role, 'billing:read')).toBe(true);
    }
    for (const role of ['HOST', 'ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'billing:read')).toBe(false);
    }
  });

  it('billing:read is a READ — absent from MUTATING/PRIVILEGED (AUDITOR stays read-only, SC-011)', () => {
    expect(MUTATING_PERMISSIONS.has('billing:read')).toBe(false);
    expect(PRIVILEGED_PERMISSIONS.has('billing:read')).toBe(false);
    for (const permission of ROLE_PERMISSIONS.AUDITOR) {
      expect(MUTATING_PERMISSIONS.has(permission)).toBe(false);
    }
  });

  it('billing:manage is held by {OWNER} only (Owner is the billing authority) — NOT Auditor/Admin', () => {
    expect(roleHasPermission('OWNER', 'billing:manage')).toBe(true);
    for (const role of ['ADMIN', 'AUDITOR', 'HOST', 'ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'billing:manage')).toBe(false);
    }
  });

  it('billing:manage is MUTATING + PRIVILEGED (Owner-only commercial mutation, MFA-gated)', () => {
    expect(MUTATING_PERMISSIONS.has('billing:manage')).toBe(true);
    expect(PRIVILEGED_PERMISSIONS.has('billing:manage')).toBe(true);
  });
});

describe('Notification permissions (feature 016, data-model.md §7)', () => {
  it('notification:read + notification:manage are present in PERMISSIONS', () => {
    expect(PERMISSIONS).toContain('notification:read');
    expect(PERMISSIONS).toContain('notification:manage');
  });

  it('notification:read is held by {OWNER, ADMIN, AUDITOR} but NOT Host/Participant/Assistant', () => {
    for (const role of ['OWNER', 'ADMIN', 'AUDITOR'] as const) {
      expect(roleHasPermission(role, 'notification:read')).toBe(true);
    }
    for (const role of ['HOST', 'ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'notification:read')).toBe(false);
    }
  });

  it('notification:read is a READ — absent from MUTATING/PRIVILEGED (AUDITOR stays read-only, SC-008)', () => {
    expect(MUTATING_PERMISSIONS.has('notification:read')).toBe(false);
    expect(PRIVILEGED_PERMISSIONS.has('notification:read')).toBe(false);
    for (const permission of ROLE_PERMISSIONS.AUDITOR) {
      expect(MUTATING_PERMISSIONS.has(permission)).toBe(false);
    }
  });

  it('notification:manage is held by {OWNER, ADMIN} only — NOT Auditor/Host', () => {
    for (const role of ['OWNER', 'ADMIN'] as const) {
      expect(roleHasPermission(role, 'notification:manage')).toBe(true);
    }
    for (const role of ['AUDITOR', 'HOST', 'ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'notification:manage')).toBe(false);
    }
  });

  it('notification:manage is MUTATING + PRIVILEGED (Owner/Admin org config mutation, MFA-gated)', () => {
    expect(MUTATING_PERMISSIONS.has('notification:manage')).toBe(true);
    expect(PRIVILEGED_PERMISSIONS.has('notification:manage')).toBe(true);
  });
});

describe('Analytics permissions (feature 018, contracts/README.md / R4)', () => {
  it('analytics:read is present in PERMISSIONS', () => {
    expect(PERMISSIONS).toContain('analytics:read');
  });

  it('analytics:read is held by {OWNER, ADMIN, HOST, AUDITOR} but NOT Participant/Assistant', () => {
    for (const role of ['OWNER', 'ADMIN', 'HOST', 'AUDITOR'] as const) {
      expect(roleHasPermission(role, 'analytics:read')).toBe(true);
    }
    for (const role of ['ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'analytics:read')).toBe(false);
    }
  });

  it('analytics:read is a READ — absent from MUTATING/PRIVILEGED (AUDITOR stays read-only, SC-011)', () => {
    expect(MUTATING_PERMISSIONS.has('analytics:read')).toBe(false);
    expect(PRIVILEGED_PERMISSIONS.has('analytics:read')).toBe(false);
    for (const permission of ROLE_PERMISSIONS.AUDITOR) {
      expect(MUTATING_PERMISSIONS.has(permission)).toBe(false);
    }
  });

  it('revenue reuses billing:read — no new revenue permission exists', () => {
    // The revenue surface is gated by analytics:read + the EXISTING billing:read; there is no
    // bespoke revenue:* permission (R4). HOST holds analytics:read but NOT billing:read.
    expect(roleHasPermission('HOST', 'analytics:read')).toBe(true);
    expect(roleHasPermission('HOST', 'billing:read')).toBe(false);
    expect((PERMISSIONS as readonly string[]).includes('revenue:read')).toBe(false);
  });
});

describe('Integration permissions (feature 019, contracts/README.md)', () => {
  it('integration:read + integration:manage are present in PERMISSIONS', () => {
    expect(PERMISSIONS).toContain('integration:read');
    expect(PERMISSIONS).toContain('integration:manage');
  });

  it('integration:read is held by {OWNER, ADMIN, AUDITOR} but NOT Host/Participant/Assistant', () => {
    for (const role of ['OWNER', 'ADMIN', 'AUDITOR'] as const) {
      expect(roleHasPermission(role, 'integration:read')).toBe(true);
    }
    for (const role of ['HOST', 'ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'integration:read')).toBe(false);
    }
  });

  it('integration:read is a READ — absent from MUTATING/PRIVILEGED (AUDITOR stays read-only, SC-012)', () => {
    expect(MUTATING_PERMISSIONS.has('integration:read')).toBe(false);
    expect(PRIVILEGED_PERMISSIONS.has('integration:read')).toBe(false);
    // The existing AUDITOR ∩ MUTATING_PERMISSIONS = ∅ invariant proves an AUDITOR-mapped
    // machine credential can perform no integration write (C5).
    for (const permission of ROLE_PERMISSIONS.AUDITOR) {
      expect(MUTATING_PERMISSIONS.has(permission)).toBe(false);
    }
  });

  it('integration:manage is held by {OWNER, ADMIN} only — NOT Auditor/Host', () => {
    for (const role of ['OWNER', 'ADMIN'] as const) {
      expect(roleHasPermission(role, 'integration:manage')).toBe(true);
    }
    for (const role of ['AUDITOR', 'HOST', 'ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'integration:manage')).toBe(false);
    }
  });

  it('integration:manage is MUTATING + PRIVILEGED (Owner/Admin org config mutation, MFA-gated)', () => {
    expect(MUTATING_PERMISSIONS.has('integration:manage')).toBe(true);
    expect(PRIVILEGED_PERMISSIONS.has('integration:manage')).toBe(true);
  });
});

describe('Interop permissions (feature 039 — vertical interop exports + data import)', () => {
  it('interop:read + interop:manage are present in PERMISSIONS', () => {
    expect(PERMISSIONS).toContain('interop:read');
    expect(PERMISSIONS).toContain('interop:manage');
  });

  it('interop:read is held by {OWNER, ADMIN, AUDITOR} but NOT Host/Participant/Assistant', () => {
    for (const role of ['OWNER', 'ADMIN', 'AUDITOR'] as const) {
      expect(roleHasPermission(role, 'interop:read')).toBe(true);
    }
    for (const role of ['HOST', 'ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'interop:read')).toBe(false);
    }
  });

  it('interop:read is a READ — absent from MUTATING/PRIVILEGED (AUDITOR stays read-only, FR-011)', () => {
    expect(MUTATING_PERMISSIONS.has('interop:read')).toBe(false);
    expect(PRIVILEGED_PERMISSIONS.has('interop:read')).toBe(false);
    // The existing AUDITOR ∩ MUTATING_PERMISSIONS = ∅ invariant proves an AUDITOR-mapped
    // machine credential can perform no interop write.
    for (const permission of ROLE_PERMISSIONS.AUDITOR) {
      expect(MUTATING_PERMISSIONS.has(permission)).toBe(false);
    }
  });

  it('interop:manage is held by {OWNER, ADMIN} only — NOT Auditor/Host', () => {
    for (const role of ['OWNER', 'ADMIN'] as const) {
      expect(roleHasPermission(role, 'interop:manage')).toBe(true);
    }
    for (const role of ['AUDITOR', 'HOST', 'ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'interop:manage')).toBe(false);
    }
  });

  it('interop:manage is MUTATING + PRIVILEGED (Owner/Admin org mutation, MFA-gated)', () => {
    expect(MUTATING_PERMISSIONS.has('interop:manage')).toBe(true);
    expect(PRIVILEGED_PERMISSIONS.has('interop:manage')).toBe(true);
  });
});

describe('Breach permissions (feature 022, DPDP s.8(6))', () => {
  it('breach:read + breach:manage are present in PERMISSIONS', () => {
    expect(PERMISSIONS).toContain('breach:read');
    expect(PERMISSIONS).toContain('breach:manage');
  });

  it('breach:read is held by {OWNER, ADMIN, AUDITOR} but NOT Host/Participant/Assistant', () => {
    for (const role of ['OWNER', 'ADMIN', 'AUDITOR'] as const) {
      expect(roleHasPermission(role, 'breach:read')).toBe(true);
    }
    for (const role of ['HOST', 'ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'breach:read')).toBe(false);
    }
  });

  it('breach:read is a READ — absent from MUTATING/PRIVILEGED (AUDITOR stays read-only)', () => {
    expect(MUTATING_PERMISSIONS.has('breach:read')).toBe(false);
    expect(PRIVILEGED_PERMISSIONS.has('breach:read')).toBe(false);
    for (const permission of ROLE_PERMISSIONS.AUDITOR) {
      expect(MUTATING_PERMISSIONS.has(permission)).toBe(false);
    }
  });

  it('breach:manage is held by {OWNER, ADMIN} only (least privilege) — NOT Auditor/Host', () => {
    for (const role of ['OWNER', 'ADMIN'] as const) {
      expect(roleHasPermission(role, 'breach:manage')).toBe(true);
    }
    for (const role of ['AUDITOR', 'HOST', 'ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'breach:manage')).toBe(false);
    }
  });

  it('breach:manage is MUTATING + PRIVILEGED (Owner/Admin org compliance mutation, MFA-gated)', () => {
    expect(MUTATING_PERMISSIONS.has('breach:manage')).toBe(true);
    expect(PRIVILEGED_PERMISSIONS.has('breach:manage')).toBe(true);
  });
});

describe('Legal-agreement permissions (feature 026)', () => {
  it('legal:read + legal:manage are present in PERMISSIONS', () => {
    expect(PERMISSIONS).toContain('legal:read');
    expect(PERMISSIONS).toContain('legal:manage');
  });

  it('legal:read is held by {OWNER, ADMIN, AUDITOR} but NOT Host/Participant/Assistant', () => {
    for (const role of ['OWNER', 'ADMIN', 'AUDITOR'] as const) {
      expect(roleHasPermission(role, 'legal:read')).toBe(true);
    }
    for (const role of ['HOST', 'ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'legal:read')).toBe(false);
    }
  });

  it('legal:read is a READ — absent from MUTATING/PRIVILEGED (AUDITOR stays read-only, SC-004)', () => {
    expect(MUTATING_PERMISSIONS.has('legal:read')).toBe(false);
    expect(PRIVILEGED_PERMISSIONS.has('legal:read')).toBe(false);
    for (const permission of ROLE_PERMISSIONS.AUDITOR) {
      expect(MUTATING_PERMISSIONS.has(permission)).toBe(false);
    }
  });

  it('legal:manage is held by {OWNER, ADMIN} only (least privilege) — NOT Auditor/Host', () => {
    for (const role of ['OWNER', 'ADMIN'] as const) {
      expect(roleHasPermission(role, 'legal:manage')).toBe(true);
    }
    for (const role of ['AUDITOR', 'HOST', 'ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'legal:manage')).toBe(false);
    }
  });

  it('legal:manage is MUTATING + PRIVILEGED (Owner/Admin org compliance mutation, MFA-gated)', () => {
    expect(MUTATING_PERMISSIONS.has('legal:manage')).toBe(true);
    expect(PRIVILEGED_PERMISSIONS.has('legal:manage')).toBe(true);
  });
});

describe('Matter permissions (feature 036 — tele-law matter / case management)', () => {
  it('matter:read + matter:manage are present in PERMISSIONS', () => {
    expect(PERMISSIONS).toContain('matter:read');
    expect(PERMISSIONS).toContain('matter:manage');
  });

  it('matter:read is held by {OWNER, ADMIN, AUDITOR} but NOT Host/Participant/Assistant', () => {
    for (const role of ['OWNER', 'ADMIN', 'AUDITOR'] as const) {
      expect(roleHasPermission(role, 'matter:read')).toBe(true);
    }
    for (const role of ['HOST', 'ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'matter:read')).toBe(false);
    }
  });

  it('matter:read is a READ — absent from MUTATING/PRIVILEGED (AUDITOR stays read-only, US5)', () => {
    expect(MUTATING_PERMISSIONS.has('matter:read')).toBe(false);
    expect(PRIVILEGED_PERMISSIONS.has('matter:read')).toBe(false);
    for (const permission of ROLE_PERMISSIONS.AUDITOR) {
      expect(MUTATING_PERMISSIONS.has(permission)).toBe(false);
    }
  });

  it('matter:manage is held by {OWNER, ADMIN} only (least privilege) — NOT Auditor/Host', () => {
    for (const role of ['OWNER', 'ADMIN'] as const) {
      expect(roleHasPermission(role, 'matter:manage')).toBe(true);
    }
    for (const role of ['AUDITOR', 'HOST', 'ASSISTANT', 'PARTICIPANT'] as const) {
      expect(roleHasPermission(role, 'matter:manage')).toBe(false);
    }
  });

  it('matter:manage is MUTATING + PRIVILEGED (Owner/Admin evidentiary mutation, MFA-gated)', () => {
    expect(MUTATING_PERMISSIONS.has('matter:manage')).toBe(true);
    expect(PRIVILEGED_PERMISSIONS.has('matter:manage')).toBe(true);
  });
});
