/**
 * RBAC permission matrix — the single executable encoding of spec FR-017
 * (research R1). The six roles and their capabilities are product law
 * (constitution Article VI), not tenant data: the API's PermissionsGuard
 * enforces this table; frontends import the same table to hide/disable UI
 * (never to authorize).
 */

/** The six fixed organization roles (FR-012). Matches @repo/database OrgRole. */
export const ORG_ROLES = [
  'OWNER',
  'ADMIN',
  'HOST',
  'ASSISTANT',
  'PARTICIPANT',
  'AUDITOR',
] as const;

export type OrgRole = (typeof ORG_ROLES)[number];

/**
 * Permission identifiers — one per FR-017 capability row reachable in
 * feature 001 (billing:manage is the reserved Owner-exclusive slot for
 * feature 015).
 */
export const PERMISSIONS = [
  'org:settings:read',
  'org:settings:update',
  'org:domains:manage',
  'member:read',
  'member:role:update',
  'member:role:update:privileged',
  'member:revoke',
  'member:revoke:privileged',
  'member:mfa:reset',
  'member:password:force-reset',
  'invitation:create',
  'invitation:create:privileged',
  'invitation:read',
  'invitation:revoke',
  'guest_authorization:create',
  'guest_authorization:revoke',
  'guest_identity:read',
  'audit:read',
  'billing:manage',
  // Feature 002 — meetings & scheduling (R5).
  'meeting:create',
  'meeting:read',
  'meeting:read:any',
  'meeting:update',
  'meeting:cancel',
  'meeting:delegate:manage',
  'meeting:schedule:delegated',
  // Feature 003 — lobby, waiting room & admission control (R5/FR-031).
  'lobby:read',
  'lobby:admit',
  'lobby:lock',
  'lobby:policy:manage',
  // Feature 004 — audio/video session experience (R5).
  'session:read', // staff observation of live roster/quality for owned meetings
  'session:moderate', // Feature 027 — staff abuse-report review (Owner/Admin org-wide + Host own-scope); mutating, NOT privileged (Host holds it own-scope, the attendance:manage precedent)
  // Feature 006 — chat & message history (contracts/chat-export.md, FR-022).
  'chat:export', // compliance export of a session's chat — a READ, mapped to Owner/Admin/Auditor
  // Feature 008 — recording & playback (contracts/recording-access.md, FR-014).
  'recording:read', // admin recording library / access-log / integrity-verify read — Owner/Admin/Auditor
  // Feature 010 — files & document workflow (contracts/files-admin.md, FR-014).
  'file:read', // admin file library / access-log read — Owner/Admin/Auditor; non-mutating
  // Feature 011 — niche workflow templates (contracts/templates-admin.md, C7).
  'template:read', // admin catalog / get read — Owner/Admin/Auditor; non-mutating
  'template:manage', // create/clone/edit/archive — Owner/Admin only; mutating
  // Feature 012 — consent, notices & acknowledgments (contracts/policies-admin.md).
  'consent:read', // policy catalog / acceptances view+export — Owner/Admin/Auditor; non-mutating
  'consent:manage', // author/version/retire / on-behalf withdrawal / erasure — Owner/Admin only; mutating + privileged
  // Feature 013 — attendance & participation tracking (contracts/README.md).
  'attendance:read', // report / export / certificate list — Owner/Admin/Auditor + Host own-scope; non-mutating
  'attendance:manage', // finalize / override / issue / revoke — Owner/Admin + Host own-scope; mutating (NOT privileged: Host holds it own-scope, the lobby:admit precedent)
  // Feature 014 — admin console (org settings, retention, legal hold, diagnostics).
  'retention:read', // retention GET + legal-hold list — Owner/Admin/Auditor; non-mutating
  'retention:manage', // retention PUT — Owner/Admin only; mutating + privileged (MFA-gated)
  'legalhold:manage', // legal-hold place/lift — Owner/Admin only; mutating + privileged (MFA-gated)
  'diagnostics:read', // support diagnostics (health + redacted timeline) — Owner/Admin/Auditor; non-mutating
  'compliance:read', // org health score + compliance checklist — Owner/Admin/Auditor; non-mutating
  // Feature 015 — billing & subscriptions (contracts/README.md "Permissions used / added").
  // billing:manage ALREADY present above (Owner-only; mutating + privileged + MFA-gated).
  // billing:read is the read companion (Owner/Admin/Auditor) — never mutating, never privileged.
  'billing:read', // subscription/seats/add-ons/invoices/entitlements/plans GET — Owner/Admin/Auditor; non-mutating
  // Feature 016 — notifications & reminders (data-model.md §7).
  'notification:read', // template GET + lead-time GET + delivery-log GET — Owner/Admin/Auditor; non-mutating
  'notification:manage', // template author/edit + lead-time PUT — Owner/Admin only; mutating + privileged (MFA-gated)
  // Feature 017 — branding & white-labeling (contracts/branding-settings.md, research R9).
  'branding:read', // branding GET + preview — Owner/Admin/Auditor; non-mutating
  'branding:manage', // branding PUT + logo upload — Owner/Admin only; mutating + privileged (MFA-gated)
  // Feature 018 — analytics & reporting (contracts/README.md, research R4).
  // analytics:read is the read gate for every analytics surface (usage / practitioner /
  // vertical / compliance-summary / export). Owner/Admin/Auditor read org-wide; HOST holds it
  // own-scoped (a query-level filter at the data-access layer, the attendance:read precedent).
  // Revenue reuses the existing billing:read gate — NO new permission. analytics:read is
  // non-mutating (never in MUTATING/PRIVILEGED — the Auditor read-only invariant).
  'analytics:read',
  // Feature 019 — integrations (calendar sync, webhooks, public API).
  // integration:read = read credentials/webhooks/deliveries/calendar list +
  // delivery-log views (Owner/Admin/Auditor; mirrors audit:read; never mutating).
  // integration:manage = issue/scope/rotate/revoke a credential, register/change/
  // delete a subscription, replay a delivery, connect/disconnect a calendar
  // (Owner/Admin only; mutating + privileged → MFA-gated). A machine credential maps
  // to one of the six roles and inherits that role's permissions — it gets NO new
  // permission (the public-API authorization is the existing per-endpoint matrix).
  'integration:read',
  'integration:manage',
  // Feature 039 — vertical interop exports + data import. interop:read = list/get export +
  // import jobs, view the per-row dry-run report, download a produced artifact
  // (Owner/Admin/Auditor; mirrors integration:read / audit:read; never mutating). interop:manage
  // = request a vertical export, run an import dry-run, apply an import (Owner/Admin only;
  // mutating + privileged → MFA-gated, like integration:manage — a vertical data egress / a bulk
  // identity onboarding is a trust-relevant org mutation). A machine credential mapped to
  // Owner/Admin inherits interop:* (no new public-API path).
  'interop:read',
  'interop:manage',
  // Feature 022 — personal-data breach notification (DPDP s.8(6)).
  // breach:read = view the org's breach-incident register + one incident's evidence
  // ledger (Owner/Admin/Auditor; mirrors audit:read; never mutating). breach:manage =
  // file an incident, assess the cohort, dispatch the Board + principal notices, close
  // an incident (Owner/Admin only; mutating + privileged → MFA-gated).
  'breach:read',
  'breach:manage',
  // Feature 026 — versioned legal agreements + Trust Center.
  // legal:read = view the org's legal-agreement catalog + a single agreement + its
  // acceptance evidence (list + export) (Owner/Admin/Auditor; mirrors audit:read; never
  // mutating). legal:manage = author an agreement, publish a new version, retire an
  // agreement, and record the org's acceptance of a version (Owner/Admin only; mutating +
  // privileged → MFA-gated). The @Public Trust-Center read needs NO permission.
  'legal:read',
  'legal:manage',
  // Feature 034 — public booking + client payment collection. Mirrors attendance:read/manage
  // EXACTLY (the spec mandate): booking:read = view the org's bookable pages + bookings +
  // waitlist (Owner/Admin/Auditor + Host own-scope; non-mutating). booking:manage = publish/
  // unpublish a page, open/close slots, mark no-show / late-cancel charging the fee, promote
  // the waitlist (Owner/Admin + Host own-scope; mutating, NOT privileged — Host holds it
  // own-scope, the attendance:manage / lobby:admit precedent). Own-scope (page
  // practitionerAccountId === actor.accountId) is a service-layer gate, not a guard cell.
  'booking:read',
  'booking:manage',
  // Feature 036 — tele-law matter / case management. matter:read = view the org's matters +
  // their links + exhibits + §65B recording certifications (Owner/Admin/Auditor; mirrors
  // audit:read; never mutating). matter:manage = create/update/close a matter, link/unlink a
  // meeting/recording/file/session, introduce an exhibit (gap-free per-matter marking), certify
  // a recording (append-only §65B), and bulk-place a legal hold across a matter (reusing 014)
  // (Owner/Admin only; mutating + privileged → MFA-gated). The §65B certification + the bulk
  // legal-hold are trust-relevant evidentiary mutations, so matter:manage is privileged like
  // legalhold:manage / consent:manage.
  'matter:read',
  'matter:manage',
  // Feature 037 — EDUCATION courses, cohorts & enrollment. Mirrors attendance:read/manage
  // EXACTLY (the spec mandate): course:read = view the org's courses + cohorts + rosters +
  // completions (Owner/Admin/Auditor + Host own-scope; non-mutating). course:manage = create/
  // publish a course, create a cohort + add cohort sessions, enroll/withdraw a learner, finalize
  // an attendance-derived completion, issue a completion certificate (Owner/Admin + Host
  // own-scope; mutating, NOT privileged — Host holds it own-scope, the attendance:manage /
  // booking:manage / lobby:admit precedent). Own-scope (Cohort.instructorAccountId === actor.
  // accountId) is a service-layer gate, not a guard cell.
  'course:read',
  'course:manage',
  // Feature 038 — in-session engagement (polls/quizzes, Q&A, reactions). engagement:manage =
  // the host-side post-session staff READ of a meeting's polls/quizzes/Q&A/reaction aggregates
  // (Owner/Admin org-wide + Host own-scope via Meeting.hostAccountId). The LIVE host open/close/
  // answer/dismiss actions run on the @Public session-token path (host-vs-participant authz from
  // the token, NO permission — the 027 moderation precedent); the participant vote/ask/upvote/
  // react actions are @Public session-token actions with NO permission either. Mirrors
  // session:moderate / attendance:manage EXACTLY: mutating (a host engagement action mutates the
  // poll/Q&A lifecycle), NOT privileged (the Host holds it own-scope). Own-scope is a service-layer
  // gate, not a guard cell.
  'engagement:manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/**
 * FR-017 — the authoritative matrix. ✓ cells are present; blank cells are
 * absent (default-deny governs anything not listed, FR-013).
 *
 * "Own"-scoped cells (HOST guest authorizations/identities) grant the
 * permission here; the own-resource restriction is a query-level filter at
 * the data-access layer (research R8/R9), not a guard concern.
 */
export const ROLE_PERMISSIONS: Record<OrgRole, ReadonlySet<Permission>> = {
  OWNER: new Set<Permission>([
    'org:settings:read',
    'org:settings:update',
    'org:domains:manage',
    'member:read',
    'member:role:update',
    'member:role:update:privileged',
    'member:revoke',
    'member:revoke:privileged',
    'member:mfa:reset',
    'member:password:force-reset',
    'invitation:create',
    'invitation:create:privileged',
    'invitation:read',
    'invitation:revoke',
    'guest_authorization:create',
    'guest_authorization:revoke',
    'guest_identity:read',
    'audit:read',
    'billing:manage',
    'meeting:create',
    'meeting:read',
    'meeting:read:any',
    'meeting:update',
    'meeting:cancel',
    'meeting:delegate:manage',
    'lobby:read',
    'lobby:admit',
    'lobby:lock',
    'lobby:policy:manage',
    'session:read',
    // Feature 027 — staff abuse-report review (org-wide for the Owner).
    'session:moderate',
    'chat:export',
    'recording:read',
    'file:read',
    'template:read',
    'template:manage',
    'consent:read',
    'consent:manage',
    'attendance:read',
    'attendance:manage',
    // Feature 014 — admin console: the three reads + the two mutating ones (Owner).
    'retention:read',
    'retention:manage',
    'legalhold:manage',
    'diagnostics:read',
    'compliance:read',
    // Feature 015 — billing read (Owner holds billing:manage above + the read).
    'billing:read',
    // Feature 016 — notifications: Owner holds both the read and the manage.
    'notification:read',
    'notification:manage',
    // Feature 017 — branding: Owner holds both the read and the manage.
    'branding:read',
    'branding:manage',
    // Feature 018 — analytics read (org-wide for the Owner).
    'analytics:read',
    // Feature 019 — integrations: Owner holds both the read and the manage.
    'integration:read',
    'integration:manage',
    // Feature 039 — interop: Owner holds both the read and the manage.
    'interop:read',
    'interop:manage',
    // Feature 022 — breach notification: Owner holds both the read and the manage.
    'breach:read',
    'breach:manage',
    // Feature 026 — legal agreements: Owner holds both the read and the manage.
    'legal:read',
    'legal:manage',
    // Feature 034 — booking: Owner holds both the read and the org-wide manage.
    'booking:read',
    'booking:manage',
    // Feature 036 — matters: Owner holds both the read and the manage.
    'matter:read',
    'matter:manage',
    // Feature 037 — courses: Owner holds both the read and the org-wide manage.
    'course:read',
    'course:manage',
    // Feature 038 — engagement: Owner holds the org-wide staff read of session engagement.
    'engagement:manage',
  ]),
  ADMIN: new Set<Permission>([
    'org:settings:read',
    'org:settings:update',
    'org:domains:manage',
    'member:read',
    'member:role:update',
    'member:revoke',
    'member:mfa:reset',
    'member:password:force-reset',
    'invitation:create',
    'invitation:read',
    'invitation:revoke',
    'guest_authorization:create',
    'guest_authorization:revoke',
    'guest_identity:read',
    'audit:read',
    'meeting:create',
    'meeting:read',
    'meeting:read:any',
    'meeting:update',
    'meeting:cancel',
    'meeting:delegate:manage',
    'lobby:read',
    'lobby:admit',
    'lobby:lock',
    'lobby:policy:manage',
    'session:read',
    // Feature 027 — staff abuse-report review (org-wide for the Admin).
    'session:moderate',
    'chat:export',
    'recording:read',
    'file:read',
    'template:read',
    'template:manage',
    'consent:read',
    'consent:manage',
    'attendance:read',
    'attendance:manage',
    // Feature 014 — admin console: the three reads + the two mutating ones (Admin).
    'retention:read',
    'retention:manage',
    'legalhold:manage',
    'diagnostics:read',
    'compliance:read',
    // Feature 015 — billing read (Admin is the finance admin; billing:manage is an
    // access-policy choice not granted here, Owner-only — contracts/README.md note).
    'billing:read',
    // Feature 016 — notifications: Admin holds both the read and the manage.
    'notification:read',
    'notification:manage',
    // Feature 017 — branding: Admin holds both the read and the manage.
    'branding:read',
    'branding:manage',
    // Feature 018 — analytics read (org-wide for the Admin).
    'analytics:read',
    // Feature 019 — integrations: Admin holds both the read and the manage.
    'integration:read',
    'integration:manage',
    // Feature 039 — interop: Admin holds both the read and the manage.
    'interop:read',
    'interop:manage',
    // Feature 022 — breach notification: Admin holds both the read and the manage.
    'breach:read',
    'breach:manage',
    // Feature 026 — legal agreements: Admin holds both the read and the manage.
    'legal:read',
    'legal:manage',
    // Feature 034 — booking: Admin holds both the read and the org-wide manage.
    'booking:read',
    'booking:manage',
    // Feature 036 — matters: Admin holds both the read and the manage.
    'matter:read',
    'matter:manage',
    // Feature 037 — courses: Admin holds both the read and the org-wide manage.
    'course:read',
    'course:manage',
    // Feature 038 — engagement: Admin holds the org-wide staff read of session engagement.
    'engagement:manage',
  ]),
  HOST: new Set<Permission>([
    'org:settings:read',
    'member:read',
    'guest_authorization:create',
    'guest_authorization:revoke',
    'guest_identity:read',
    // HOST manages own meetings (own-scope enforced at the data-access layer, R5).
    'meeting:create',
    'meeting:read',
    'meeting:update',
    'meeting:cancel',
    // HOST owns the lobby for own meetings (own-scope at the service layer, R5).
    'lobby:read',
    'lobby:admit',
    'lobby:lock',
    'lobby:policy:manage',
    // HOST observes own meetings' live session (own-scope at the service layer, R5).
    'session:read',
    // Feature 027 — HOST reviews abuse reports for OWN sessions (own-scope at the service
    // layer via Meeting.hostAccountId, like session:read/attendance:manage; FR-005).
    'session:moderate',
    // Feature 013 — HOST views + manages attendance for OWN sessions (own-scope at the
    // service layer via Meeting.hostAccountId, like session:read; FR-016/FR-033).
    'attendance:read',
    'attendance:manage',
    // Feature 018 — analytics read (HOST holds it but is OWN-SCOPED in the query — its own
    // practitioner productivity + own-scope slice; it is denied the org-wide usage surface
    // and revenue at the data-access layer, R4/FR-022).
    'analytics:read',
    // Feature 034 — HOST views + manages booking for OWN pages (own-scope at the service
    // layer via BookablePage.practitionerAccountId, like attendance:manage; FR-004). Mutating
    // but NOT privileged — the Host holds it own-scope, the attendance:manage precedent.
    'booking:read',
    'booking:manage',
    // Feature 037 — HOST (the instructor) views + manages courses/cohorts for OWN cohorts
    // (own-scope at the service layer via Cohort.instructorAccountId, like attendance:manage;
    // FR-008). Mutating but NOT privileged — the Host holds it own-scope, the attendance:manage
    // precedent.
    'course:read',
    'course:manage',
    // Feature 038 — HOST reviews engagement (polls/quizzes/Q&A/reaction aggregates) for OWN
    // sessions (own-scope at the service layer via Meeting.hostAccountId, like session:moderate /
    // attendance:manage; FR-007). Mutating but NOT privileged — the Host holds it own-scope.
    'engagement:manage',
  ]),
  ASSISTANT: new Set<Permission>([
    'org:settings:read',
    'member:read',
    // ASSISTANT holds the write permissions so the role-only guard admits it;
    // the live-delegation requirement is the service-layer gate (R5).
    'meeting:read',
    'meeting:schedule:delegated',
    'meeting:create',
    'meeting:update',
    'meeting:cancel',
    // ASSISTANT holds read+admit so the role-only guard admits it; the live
    // pre-screening grant is the service-layer gate (R5), exactly like delegated
    // scheduling. NOT lobby:lock / lobby:policy:manage.
    'lobby:read',
    'lobby:admit',
  ]),
  PARTICIPANT: new Set<Permission>([]),
  AUDITOR: new Set<Permission>([
    'org:settings:read',
    'member:read',
    'invitation:read',
    'guest_identity:read',
    'audit:read',
    // AUDITOR is read-only — read permissions only, zero mutating (FR-014).
    'meeting:read',
    'meeting:read:any',
    // chat:export is a READ (a compliance export) — the AUDITOR holds it and
    // stays read-only; NOT added to MUTATING_PERMISSIONS (FR-014 invariant).
    'chat:export',
    // recording:read is a READ (the recording library / access-log / verify) —
    // the AUDITOR holds it read-only; NOT a mutating permission (FR-014 invariant).
    'recording:read',
    // file:read is a READ (the file library / access-log) — the AUDITOR holds it
    // read-only; NOT a mutating permission (FR-014 invariant).
    'file:read',
    // template:read is a READ (the template catalog / get) — the AUDITOR holds it
    // read-only; NOT a mutating permission (preserving the FR-014 invariant). The
    // AUDITOR does NOT hold template:manage (clone/edit/archive are Owner/Admin only).
    'template:read',
    // consent:read is a READ (the policy catalog / acceptances view+export) — the
    // AUDITOR holds it read-only; NOT a mutating permission (FR-024 invariant). The
    // AUDITOR does NOT hold consent:manage (author/version/retire/withdraw are
    // Owner/Admin only — SC-007).
    'consent:read',
    // attendance:read is a READ (the attendance report / export / certificate list) —
    // the AUDITOR holds it read-only; NOT a mutating permission (the FR-016/Article VI
    // read-only invariant). The AUDITOR does NOT hold attendance:manage (finalize /
    // override / issue / revoke are Owner/Admin + Host own-scope only — SC-006/SC-014).
    'attendance:read',
    // Feature 014 — admin console: the AUDITOR holds the three READ permissions only
    // (retention:read / diagnostics:read / compliance:read), read-only — NOT
    // retention:manage / legalhold:manage (Owner/Admin-only mutating + privileged, SC-012).
    'retention:read',
    'diagnostics:read',
    'compliance:read',
    // Feature 015 — billing:read is a READ (subscription/seats/invoices/entitlements
    // catalog) — the AUDITOR holds it read-only; NOT in MUTATING_PERMISSIONS so the
    // matrix test automatically proves the Auditor cannot perform any billing write
    // (SC-011). The AUDITOR does NOT hold billing:manage (Owner-only mutating).
    'billing:read',
    // Feature 016 — notification:read is a READ (template/lead-time/delivery-log GET) —
    // the AUDITOR holds it read-only; NOT in MUTATING_PERMISSIONS so the matrix test
    // proves the Auditor can view the log but never author/trigger/resend (SC-008). The
    // AUDITOR does NOT hold notification:manage (Owner/Admin-only mutating + privileged).
    'notification:read',
    // Feature 017 — branding:read is a READ (branding GET + preview) — the AUDITOR holds
    // it read-only; NOT in MUTATING_PERMISSIONS so the matrix test proves the Auditor can
    // view branding but never edit it (FR-020/US1-AS5). The AUDITOR does NOT hold
    // branding:manage (Owner/Admin-only mutating + privileged).
    'branding:read',
    // Feature 018 — analytics:read is a READ (every analytics report surface) — the AUDITOR
    // holds it read-only; NOT in MUTATING_PERMISSIONS so the matrix test proves the Auditor
    // can view analytics but mutate nothing (no analytics mutation exists). The Auditor's
    // billing:read (above) also unlocks the billing-gated revenue read, staying read-only.
    'analytics:read',
    // Feature 019 — integration:read is a READ (credentials/webhooks/deliveries/calendar
    // list + delivery-log views) — the AUDITOR holds it read-only; NOT in
    // MUTATING_PERMISSIONS so the matrix test proves the Auditor (and an AUDITOR-mapped
    // machine credential) can view integration config but mutate nothing (SC-012/C5). The
    // AUDITOR does NOT hold integration:manage (Owner/Admin-only mutating + privileged).
    'integration:read',
    // Feature 039 — interop:read is a READ (list/get export+import jobs, the per-row dry-run
    // report, download a produced artifact) — the AUDITOR holds it read-only; NOT in
    // MUTATING_PERMISSIONS so the matrix test proves the Auditor can view the interop trail but
    // request/dry-run/apply nothing (FR-011/SC-004). The AUDITOR does NOT hold interop:manage
    // (Owner/Admin-only mutating + privileged).
    'interop:read',
    // Feature 022 — breach:read is a READ (the breach-incident register + one incident's
    // evidence ledger) — the AUDITOR holds it read-only; NOT in MUTATING_PERMISSIONS so the
    // matrix test proves the Auditor can view the breach trail but file/assess/notify/close
    // nothing. The AUDITOR does NOT hold breach:manage (Owner/Admin-only mutating + privileged).
    'breach:read',
    // Feature 026 — legal:read is a READ (the legal-agreement catalog + a single agreement +
    // its acceptance evidence list/export) — the AUDITOR holds it read-only; NOT in
    // MUTATING_PERMISSIONS so the matrix test proves the Auditor can view the agreement trail
    // but author/version/retire/accept nothing (SC-004). The AUDITOR does NOT hold legal:manage
    // (Owner/Admin-only mutating + privileged).
    'legal:read',
    // Feature 034 — booking:read is a READ (the org's bookable pages + bookings + waitlist) —
    // the AUDITOR holds it read-only; NOT in MUTATING_PERMISSIONS so the matrix test proves the
    // Auditor can view the booking trail but publish/open/cancel/charge nothing (FR-004). The
    // AUDITOR does NOT hold booking:manage (Owner/Admin + Host own-scope only — the
    // attendance:read/manage precedent EXACTLY).
    'booking:read',
    // Feature 036 — matter:read is a READ (the matters catalog + a matter's links / exhibits /
    // §65B certifications) — the AUDITOR holds it read-only; NOT in MUTATING_PERMISSIONS so the
    // matrix test proves the Auditor can view the case trail but create/link/introduce/certify/
    // bulk-hold nothing (US5/FR-009). The AUDITOR does NOT hold matter:manage (Owner/Admin-only
    // mutating + privileged).
    'matter:read',
    // Feature 037 — course:read is a READ (the org's courses + cohorts + rosters + completions) —
    // the AUDITOR holds it read-only; NOT in MUTATING_PERMISSIONS so the matrix test proves the
    // Auditor can view the education trail but create/publish/enroll/finalize/issue nothing
    // (FR-008). The AUDITOR does NOT hold course:manage (Owner/Admin + Host own-scope only — the
    // attendance:read/manage precedent EXACTLY).
    'course:read',
  ]),
};

/**
 * Permissions that mutate organization state. The AUDITOR role must hold
 * none of these (FR-014) — proven by the matrix test.
 */
export const MUTATING_PERMISSIONS: ReadonlySet<Permission> = new Set<Permission>([
  'org:settings:update',
  'org:domains:manage',
  'member:role:update',
  'member:role:update:privileged',
  'member:revoke',
  'member:revoke:privileged',
  'member:mfa:reset',
  'member:password:force-reset',
  'invitation:create',
  'invitation:create:privileged',
  'invitation:revoke',
  'guest_authorization:create',
  'guest_authorization:revoke',
  'billing:manage',
  'meeting:create',
  'meeting:update',
  'meeting:cancel',
  'meeting:delegate:manage',
  // Feature 003 — lobby mutating permissions (NOT privileged: no MFA step-up,
  // the host may hold a meeting_host session token, R5).
  'lobby:admit',
  'lobby:lock',
  'lobby:policy:manage',
  // Feature 011 — managing org templates mutates org state (clone/edit/archive).
  // template:read is intentionally ABSENT (the Auditor read-only invariant).
  'template:manage',
  // Feature 012 — managing consent policies / on-behalf withdrawal / erasure mutates
  // org state. consent:read is intentionally ABSENT (the Auditor read-only invariant).
  'consent:manage',
  // Feature 013 — finalize / override / issue / revoke mutate attendance evidence.
  // NOT privileged (no MFA step-up): the Host holds it own-scope, the lobby:admit
  // precedent. attendance:read is intentionally ABSENT (the Auditor read-only invariant).
  'attendance:manage',
  // Feature 027 — the staff abuse-report review mutates the report's review state (start
  // review / resolve / dismiss). NOT privileged (no MFA step-up): the Host holds it
  // own-scope, the attendance:manage precedent. The Auditor does NOT hold session:moderate.
  'session:moderate',
  // Feature 014 — admin console: setting a retention value / placing-lifting a legal
  // hold mutates org compliance posture. retention:read / diagnostics:read /
  // compliance:read are intentionally ABSENT (the Auditor read-only invariant, SC-012).
  'retention:manage',
  'legalhold:manage',
  // Feature 016 — authoring templates / setting the org lead-time set mutates org config.
  // notification:read is intentionally ABSENT (the Auditor read-only invariant, SC-008).
  'notification:manage',
  // Feature 017 — branding PUT / logo upload mutates org branding config. branding:read
  // is intentionally ABSENT (the Auditor read-only invariant, FR-020/US1-AS5).
  'branding:manage',
  // Feature 019 — issuing/scoping/rotating/revoking a credential, registering/changing/
  // deleting a subscription, replaying a delivery, connecting/disconnecting a calendar all
  // mutate org integration state. integration:read is intentionally ABSENT (the Auditor
  // read-only invariant — an AUDITOR-mapped machine credential inherits read-only, SC-012).
  'integration:manage',
  // Feature 039 — requesting a vertical export, running an import dry-run, and applying an
  // import all mutate org interop state (an export artifact, a member/guest/enrollment write).
  // interop:read is intentionally ABSENT (the Auditor read-only invariant — the Auditor views
  // the interop trail but mutates nothing, FR-011).
  'interop:manage',
  // Feature 022 — filing an incident, assessing the cohort, dispatching the s.8(6) notices,
  // and closing an incident all mutate org breach state. breach:read is intentionally ABSENT
  // (the Auditor read-only invariant — the Auditor views the trail but mutates nothing).
  'breach:manage',
  // Feature 026 — authoring an agreement, publishing a version, retiring an agreement, and
  // recording the org's acceptance all mutate org legal state. legal:read is intentionally
  // ABSENT (the Auditor read-only invariant — the Auditor views the agreement trail but
  // author/version/retire/accept nothing, SC-004).
  'legal:manage',
  // Feature 034 — publishing/unpublishing a page, opening/closing slots, marking no-show /
  // late-cancel charging the fee, and promoting the waitlist all mutate org booking state.
  // NOT privileged (no MFA step-up): the Host holds it own-scope, the attendance:manage /
  // lobby:admit precedent. booking:read is intentionally ABSENT (the Auditor read-only
  // invariant — the Auditor views the booking trail but mutates nothing, FR-004).
  'booking:manage',
  // Feature 036 — creating/updating/closing a matter, linking/unlinking a meeting/recording/
  // file/session, introducing an exhibit, certifying a recording (§65B), and bulk-placing a
  // legal hold across a matter all mutate org evidentiary state. matter:read is intentionally
  // ABSENT (the Auditor read-only invariant — the Auditor views the case trail but mutates
  // nothing, US5/FR-009).
  'matter:manage',
  // Feature 037 — creating/publishing a course, creating a cohort + adding sessions, enrolling/
  // withdrawing a learner, finalizing an attendance-derived completion, and issuing a completion
  // certificate all mutate org education state. NOT privileged (no MFA step-up): the Host (the
  // instructor) holds it own-scope, the attendance:manage / booking:manage precedent. course:read
  // is intentionally ABSENT (the Auditor read-only invariant — the Auditor views the education
  // trail but mutates nothing, FR-008).
  'course:manage',
  // Feature 038 — a host engagement action (open/close a poll, answer/dismiss a Q&A question)
  // mutates the poll/Q&A lifecycle; the staff post-session read reuses the same gate. NOT
  // privileged (no MFA step-up): the Host holds it own-scope, the session:moderate / attendance:
  // manage precedent. The Auditor does NOT hold engagement:manage (the read-only invariant).
  'engagement:manage',
]);

/**
 * FR-028 — the Owner/Admin-only rows of FR-017. These are MFA-gated: the
 * PermissionsGuard refuses them with 403 MFA_ENROLLMENT_REQUIRED until the
 * Owner/Admin actor has MFA enabled.
 */
export const PRIVILEGED_PERMISSIONS: ReadonlySet<Permission> =
  new Set<Permission>([
    'org:settings:update',
    'org:domains:manage',
    'member:role:update',
    'member:role:update:privileged',
    'member:revoke',
    'member:revoke:privileged',
    'member:mfa:reset',
    'member:password:force-reset',
    'invitation:create',
    'invitation:create:privileged',
    'invitation:revoke',
    'billing:manage',
    'meeting:delegate:manage',
    // Feature 011 — managing org templates is an Owner/Admin-only org mutation, so
    // it is MFA-gated like the other privileged rows (a compliance posture change).
    'template:manage',
    // Feature 012 — managing consent policies / acting on a verified data-principal
    // request is an Owner/Admin-only org mutation, MFA-gated like the privileged rows.
    'consent:manage',
    // Feature 014 — setting retention values + placing/lifting legal holds are
    // Owner/Admin-only org compliance mutations, MFA-gated like the privileged rows.
    'retention:manage',
    'legalhold:manage',
    // Feature 016 — authoring templates / setting the org lead-time set is an Owner/
    // Admin-only org config mutation, MFA-gated like the other privileged rows.
    'notification:manage',
    // Feature 017 — branding management is an Owner/Admin-only org config mutation
    // (a trust-relevant brand/posture change), MFA-gated like the other privileged rows.
    'branding:manage',
    // Feature 019 — managing integrations (credentials/webhooks/calendar) is an Owner/
    // Admin-only org config mutation (trust-relevant: an unrevocable key or an off-platform
    // egress channel), MFA-gated like the other privileged rows.
    'integration:manage',
    // Feature 039 — managing interop (requesting a vertical data export OFF-platform, applying a
    // bulk identity onboarding) is an Owner/Admin-only trust-relevant org mutation, MFA-gated
    // like integration:manage / the other privileged rows.
    'interop:manage',
    // Feature 022 — managing a breach incident (file/assess/notify/close a DPDP s.8(6)
    // breach) is an Owner/Admin-only org compliance mutation, MFA-gated like the other
    // privileged rows.
    'breach:manage',
    // Feature 026 — managing legal agreements (author/version/retire/accept a TOS/Privacy/DPA)
    // is an Owner/Admin-only org compliance mutation (the procurement gate), MFA-gated like the
    // other privileged rows.
    'legal:manage',
    // Feature 036 — managing matters (the §65B recording certification + the bulk legal-hold
    // are trust-relevant evidentiary mutations) is an Owner/Admin-only org compliance mutation,
    // MFA-gated like legalhold:manage / consent:manage / the other privileged rows.
    'matter:manage',
  ]);

/** Roles whose holders MUST enroll MFA before privileged actions (FR-028). */
export const MFA_REQUIRED_ROLES: ReadonlySet<OrgRole> = new Set<OrgRole>([
  'OWNER',
  'ADMIN',
]);

/** True when `role` holds `permission` in the FR-017 matrix. */
export function roleHasPermission(
  role: OrgRole,
  permission: Permission,
): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}
