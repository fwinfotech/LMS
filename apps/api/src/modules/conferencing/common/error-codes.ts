/**
 * T016 — stable machine-readable error-code catalog
 * (specs/001-identity-orgs-access/contracts/README.md). Clients branch on
 * `code`, never on `message`.
 */
export const ERROR_CODES = [
  'VALIDATION_FAILED',
  'PASSWORD_POLICY_VIOLATION',
  'INVALID_CREDENTIALS',
  'ACCOUNT_LOCKED',
  'EMAIL_NOT_VERIFIED',
  'INVALID_TOKEN',
  'TOKEN_ALREADY_USED',
  'TOKEN_EXPIRED',
  'PERMISSION_DENIED',
  'MFA_ENROLLMENT_REQUIRED',
  'MFA_REQUIRED_FOR_ROLE',
  'INVALID_MFA_CODE',
  'MFA_ALREADY_ENROLLED',
  'MFA_NOT_ENROLLED',
  'EMAIL_ALREADY_REGISTERED',
  'ALREADY_IN_ORGANIZATION',
  'NOT_IN_ORGANIZATION',
  'LAST_OWNER',
  'INVITATION_EXPIRED',
  'INVITATION_REVOKED',
  'INVITATION_NOT_PENDING',
  'INVITATION_EMAIL_MISMATCH',
  'ORG_DOMAIN_RESTRICTED',
  'DOMAIN_ALREADY_LISTED',
  'GUEST_AUTHORIZATION_EXPIRED',
  'GUEST_AUTHORIZATION_REVOKED',
  'INVALID_REFRESH_TOKEN',
  'SESSION_NOT_FOUND',
  'NOT_FOUND',
  'INTERNAL_ERROR',
  // Feature 002 — meetings & scheduling (contracts/README.md).
  'INVALID_MEETING_STATE',
  'MEETING_START_IN_PAST',
  'INVALID_DURATION',
  'RECURRENCE_EMPTY',
  'INVALID_RECURRENCE_RULE',
  'INVALID_TIMEZONE',
  'PLAN_LIMIT_EXCEEDED',
  'DELEGATION_REQUIRED',
  'JOIN_LINK_INVALID',
  'JOIN_LINK_REVOKED',
  'JOIN_LINK_EXPIRED',
  'MEETING_NOT_STARTED',
  'MEETING_ENDED',
  'MEETING_CANCELLED',
  'LINK_SCOPE_MISMATCH',
  // Feature 003 — lobby, waiting room & admission (contracts/README.md).
  'ROOM_LOCKED', // 409 — new arrival refused; room locked (FR-012)
  'INVALID_LOBBY_STATE', // 409 — incompatible arrival/room state (FR-028)
  'LOBBY_CAPACITY_REACHED', // 409 — admit would exceed configured capacity (FR-034)
  'NOT_WAITING', // 409 — decision targets an arrival not in WAITING
  'PRESCREEN_NOT_GRANTED', // 403 — assistant without a live grant (FR-019b)
  'ADMISSION_POLICY_OPEN', // 409 — waiting-room-only action on an OPEN meeting (FR-003)
  // Feature 004 — audio/video session experience (contracts/errors.md).
  'NOT_ADMITTED', // 403 — no ADMITTED LobbyArrival for this identity+meeting (default-deny)
  'MEDIA_CAPACITY_REACHED', // 409 — a configured cap (015/002 seam) would be exceeded
  'INVALID_MEDIA_STATE', // 409 — action incompatible with the participant's media lifecycle
  // Feature 005 — screen sharing & visual collaboration (contracts/errors.md).
  'SHARE_NOT_PERMITTED', // 403 — unauthorized share-start / non-host stopping another's share (default-deny)
  'SHARE_PERMISSION_DENIED', // 403 — host-only permission action by a non-host / cancel by a non-requester
  'SHARE_SPOTLIGHT_DENIED', // 403 — non-host attempted to set the room spotlight (default-deny)
  'ANOTHER_PARTICIPANT_SHARING', // 409 — non-host start while another is sharing under a refuse policy
  'ALREADY_PERMITTED', // 409 — request-to-share by a participant who already holds permission
  'SHARE_REQUEST_PENDING', // 409 — a second request while one is already pending (no duplicate)
  'SHARE_REQUEST_NOT_PENDING', // 409 — grant/deny/cancel on an already-decided/cancelled request
  'INVALID_SHARE_STATE', // 409 — action incompatible with the current share state
  'MEDIA_SESSION_NOT_ACTIVE', // 409 — share start/stop/spotlight on a room whose MediaSession is not live
  // Feature 006 — chat & message history (contracts/errors.md).
  'ANNOUNCE_NOT_PERMITTED', // 403 — not permitted to announce (default-deny); recorded chat.announce_denied
  'PRIVATE_NOT_PERMITTED', // 403 — private send violates the role-pair matrix; recorded chat.private_denied
  'CHAT_PERMISSION_DENIED', // 403 — host-only chat-control (set policy) by a non-host; recorded
  'PIN_NOT_PERMITTED', // 403 — non-permitted role attempted to pin/unpin; recorded
  'DELETE_NOT_PERMITTED', // 403 — non-permitted participant attempted to delete another's message; recorded chat.delete_denied
  'INVALID_CHAT_STATE', // 409 — action incompatible with the current chat state (e.g. pin a tombstone)
  // Feature 007 — breakout rooms & session segmentation (contracts/errors.md).
  'BREAKOUT_NOT_PERMITTED', // 403 — non-host breakout control (open/assign/move/return/auto-assign/timer); recorded breakout.action_denied
  'BREAKOUT_OBSERVE_NOT_PERMITTED', // 403 — role may not observe per the 001 permission model (default-deny); recorded
  'BREAKOUT_ALREADY_OPEN', // 409 — a breakout session is already OPEN for this room (close it first)
  'BREAKOUT_NOT_OPEN', // 409 — no OPEN breakout session for the action (create-room/assign/move/timer)
  'BREAKOUT_TOO_FEW_ROOMS', // 409 — opening breakouts with fewer than 2 rooms (FR-001)
  'BREAKOUT_CLOSED', // 409 — a move/assign/observe targeting a CLOSED breakout room (FR-009)
  'BREAKOUT_NO_TIMER', // 409 — extend-timer when no timer is set on the session
  // Feature 008 — recording & playback (contracts/errors.md).
  'RECORDING_NOT_PERMITTED', // 403 — non-host (or non-permitted role) start/stop (default-deny); recorded recording.start_denied/stop_denied
  'CONSENT_NOT_SATISFIED', // 403 — the consent gate is not satisfied; recording does not start; recorded recording.consent_decision(BLOCKED)+start_denied
  'RECORDING_ACCESS_DENIED', // 403 — non-permitted access / cross-recording / cross-org token (default-deny); recorded recording.access_denied
  'ACCESS_URL_EXPIRED', // 403 — an issued access URL used after expiry; recorded recording.access_denied(expired)
  'RECORDING_ALREADY_ACTIVE', // 409 — a start while a recording is already ACTIVE for this session segment (one-active guard)
  'RECORDING_NOT_ACTIVE', // 409 — a stop when no ACTIVE recording exists (a duplicate stop is an idempotent no-op)
  'RECORDING_NOT_FINALIZED', // 409 — access/verify on a recording with no finalized media (still ACTIVE/FAILED)
  'RECORDING_DELETED_BY_RETENTION', // 409 — access to a recording whose media was deleted by retention (still recorded)
  'RECORDING_INTEGRITY_FAILED', // 409 — serve/verify detected a contentHash mismatch (tamper/corruption); not silently served
  // Feature 010 — files & document workflow (contracts/errors.md).
  'FILE_NOT_PERMITTED', // 403 — default-deny: not permitted to upload/grant/revoke / not granted to preview-download; recorded file.access_denied
  'FILE_SCAN_PENDING', // 403 — the malware scan is PENDING; not accessible to anyone incl. a grant-holder (FR-007)
  'FILE_QUARANTINED', // 403 — the scan FAILED; quarantined, never served, overrides any grant (FR-008)
  'FILE_ACCESS_TOKEN_INVALID', // 403 — a forged/expired/cross-file/cross-org signed access token (default-deny)
  'UPLOAD_TOKEN_INVALID', // 403 — a forged/cross-org signed upload-target token (default-deny)
  'FILE_EXPIRED', // 409 — access to an expired/retention-deleted file (still recorded)
  'UPLOAD_AUTHORIZATION_EXPIRED', // 409 — PUT/finalize on an expired upload authorization (no stale write credential)
  'UPLOAD_AUTHORIZATION_CONSUMED', // 409 — a second PUT on an already-consumed (single-use) authorization
  'FILE_TYPE_NOT_ALLOWED', // 422 — declared/stored MIME type outside the org allow-list; nothing stored (FR-004)
  'FILE_TOO_LARGE', // 422 — declared/stored size exceeds the org/plan ceiling; nothing stored (FR-004)
  'FILE_UNREADABLE', // 422 — a stored-bytes/contentHash mismatch on serve; treated as unreadable, not corrupt bytes (FR-018)
  'INVALID_GRANT_SUBJECT', // 422 — a grant without exactly one subject form / an unknown role (FR-010)
  // Feature 011 — niche workflow templates (contracts/errors.md).
  'TEMPLATE_CONFIG_INVALID', // 422 — a malformed config on create/clone/edit; field-specific localized reason (FR-002/SC-009)
  'TEMPLATE_NOT_FOUND', // 404 — unknown id / another org / ARCHIVED-when-selectable; cross-tenant indistinguishable from nonexistent (FR-007)
  'REQUIRED_STEP_NOT_SATISFIED', // 409 — a gated action attempted while its required step is PENDING (invalid transition, Article XII)
  'REQUIRED_STEP_BYPASS_DENIED', // 403 — a forced skip / force-satisfy without the backing verdict (no silent skip, FR-016)
  // Feature 012 — consent, notices & acknowledgments (contracts/errors.md).
  'CONSENT_REQUIRED', // 403 — the join gate denies a media credential; a required policy's latest effective version is unaccepted (default-deny); records consent.join_denied
  'CONSENT_POLICY_NOT_FOUND', // 404 — unknown policy/version OR another org's (indistinguishable — tenant isolation)
  'CONSENT_VERSION_CONFLICT', // 409 — non-monotonic version publish / initial version != 1 / accepting a non-effective/superseded version (version-pinned)
  'CONSENT_DECISION_NOT_APPLICABLE', // 409 — a withdrawal with no outstanding acceptance, surfaced explicitly (R10 option)
  // Feature 023 — verifiable parental consent + age-gating (DPDP s.9).
  'CONSENT_GUARDIAN_REQUIRED', // 403 — a declared minor's consent is blocked until a VERIFIED guardian ceremony exists for the version (default-deny)
  'GUARDIAN_VERIFICATION_CONFLICT', // 409 — a duplicate active guardian ceremony for (org, subject, version) / an invalid ceremony state transition (Article XII)
  // Feature 014 — admin console (org settings, retention, legal hold, diagnostics).
  'RETENTION_OUT_OF_BOUNDS', // 400 — a retention value outside the per-class min…max bounds; nothing saved (FR-010)
  'LEGAL_HOLD_CONFLICT', // 409 — lifting an already-LIFTED hold (an invalid state transition, Article XII)
  // Feature 015 — billing & subscriptions (contracts/errors.md).
  'WEBHOOK_VALIDATION_FAILED', // 400 — bad signature OR malformed payload; rejected before billing logic (FR-019)
  'PLAN_NOT_SELECTABLE', // 409 — a retired (isActive=false) plan was selected (FR-003)
  'SEAT_FLOOR_BREACH', // 409 — a seat reduction/revocation below the active-member count; nothing changes (FR-010)
  'INVALID_SUBSCRIPTION_STATE', // 409 — an action incompatible with the subscription's current state (Article XII)
  'ADDON_STATE_CONFLICT', // 409 — an add-on transition rejected as a conflict (FR-011; default is idempotent)
  'SEAT_GRANT_STATE_CONFLICT', // 409 — revoke/lift of a non-ACTIVE grant (invalid transition, Article XII)
  'WEBHOOK_STALE_EVENT', // 409 — an event older than the last applied; newer state not overwritten (FR-020)
  // Feature 040 — monetization depth (multi-currency + metering + COGS + dunning + coupons).
  'COUPON_INACTIVE', // 422 — a coupon that is retired / not-yet-valid / expired was redeemed (FR-007)
  'COUPON_ALREADY_REDEEMED', // 409 — a coupon redeemed twice by the same org (the @@unique guard, SC-004)
  // Feature 016 — notifications & reminders (contracts/README.md).
  'NOTIFICATION_TEMPLATE_INVALID', // 422 — a malformed template on upsert (unknown placeholder / bad state-for-kind / locale)
  'NOTIFICATION_NOT_FOUND', // 404 — unknown template/log id OR another org's (indistinguishable — tenant isolation)
  'INVALID_LEAD_TIME', // 422 — a lead-time set outside bounds / duplicated / over the max count; nothing saved
  // Feature 025 — multichannel notifications (SMS + WhatsApp).
  'RECIPIENT_CONTACT_INVALID', // 422 — a contact upsert with no/both subjects, a bad E.164, or an opt-in without the channel's number; nothing saved
  // Feature 017 — branding & white-labeling (contracts/errors.md).
  'BRANDING_NOT_ENTITLED', // 403 — whiteLabel:true without the 015 branding.whiteLabel entitlement; base branding still saves (FR-015/US5-AS2)
  'BRANDING_PALETTE_UNSAFE', // 422 — a saved palette has NO AA-accessible derivation for a required pair; nothing saved (FR-005)
  'BRANDING_PATTERN_INVALID', // 422 — empty/malformed/unknown-token room-name pattern; prior pattern retained (FR-008)
  'BRAND_ASSET_TYPE_NOT_ALLOWED', // 422 — upload content type outside the allow-list; existing branding unchanged (FR-004)
  'BRAND_ASSET_TOO_LARGE', // 422 — upload exceeds BRAND_ASSET_MAX_SIZE_BYTES; existing branding unchanged (FR-004)
  // Feature 018 — analytics & reporting (contracts/errors.md).
  'ANALYTICS_SCOPE_DENIED', // 403 — own-scope/billing-gated/cross-scope analytics read/export (default-deny); recorded analytics.action_denied
  'INVALID_DATE_RANGE', // 409 — from > to / malformed date range; never coerced (Article XII)
  // Feature 019 — integrations (contracts/README.md "Error codes").
  'INTEGRATION_SCOPE_EXCEEDS_ISSUER', // 403 — credential scope broader than the org's entitlements or the issuer's authority (no escalation at issue)
  'CREDENTIAL_REVOKED', // 401 — a revoked credential/token was presented (default-deny)
  'CREDENTIAL_EXPIRED', // 401 — an expired/rotated-out credential was presented (default-deny)
  'UNKNOWN_EVENT_TYPE', // 400 — a subscription requested a type not in the event catalog (default-deny)
  'WEBHOOK_SUBSCRIPTION_DISABLED', // 409 — an action requires an ENABLED subscription
  'DELIVERY_NOT_REPLAYABLE', // 409 — replay of a delivery that cannot be replayed (e.g. soft-deleted subscription)
  'CALENDAR_ALREADY_CONNECTED', // 409 — a second CONNECTED connection for the same (org, provider)
  'CALENDAR_NOT_CONNECTED', // 409 — a reconcile/disconnect with no CONNECTED connection
  'RATE_LIMIT_EXCEEDED', // 429 — per-credential/org rate limit exceeded (typed body + Retry-After)
  'INBOUND_VALIDATION_FAILED', // 400 — an inbound third-party payload failed signature/Zod validation
  // Feature 021 — data-principal rights portal (contracts/README.md "Error codes").
  'RIGHTS_REQUEST_NOT_FOUND', // 404 — unknown rights-request id OR another org's (indistinguishable — tenant isolation)
  'RIGHTS_REQUEST_NOT_VERIFIED', // 409 — fulfil attempted before IDENTITY_VERIFIED (NO-FULFIL-BEFORE-VERIFY); nothing erased, no FULFILLED transition
  // Feature 022 — personal-data breach notification (DPDP s.8(6)).
  'BREACH_INCIDENT_NOT_FOUND', // 404 — unknown breach-incident id OR another org's (indistinguishable — tenant isolation)
  'BREACH_NOT_ASSESSED', // 409 — notify attempted before the cohort was assessed (NO-NOTIFY-BEFORE-ASSESS); nothing dispatched
  'BREACH_INVALID_STATE', // 409 — a lifecycle transition refused as an invalid state change (Article XII)
  // Feature 024 — GST-compliant invoicing.
  'CREDIT_NOTE_NO_LINES', // 422 — a credit note was issued with no lines (at least one is required)
  'EINVOICE_DISABLED', // 422 — e-invoice IRN generation requested while EINVOICE_ENABLED=false
  // Feature 026 — versioned legal agreements + Trust Center.
  'LEGAL_AGREEMENT_NOT_FOUND', // 404 — unknown agreement/id OR another org's (indistinguishable — tenant isolation)
  'LEGAL_AGREEMENT_VERSION_CONFLICT', // 409 — non-monotonic version publish / initial version != 1 / duplicate key / accept with no currently-effective version
  // Feature 027 — in-meeting moderation controls.
  'MODERATION_NOT_PERMITTED', // 403 — a non-host/non-assistant attempted a moderation action (default-deny, FR-001)
  'FORCE_MUTED', // 409 — a participant attempted to self-unmute while host-force-muted (FR-002)
  'HAND_ALREADY_RAISED', // 409 — a duplicate hand-raise while one is already RAISED (FR-004)
  'HAND_NOT_RAISED', // 409 — an acknowledge/dismiss/lower on a hand that is not RAISED (FR-004)
  'NOT_CONNECTED', // 409 — a hand-raise attempted while not connected to the room (FR-004)
  // Feature 028 — meeting access hardening.
  'PASSCODE_INVALID', // 403 — a join presented a wrong/missing per-meeting passcode (FR-002, default-deny)
  'PASSCODE_TOO_SHORT', // 422 — a set/rotate supplied a passcode shorter than MEETING_PASSCODE_MIN_LEN (US1)
  'LINK_BINDING_VIOLATION', // 403 — a 2nd distinct identity attempted to redeem a bound link (FR-003, anti-impostor)
  'REPROOF_REQUIRED', // 403 — a reconnecting guest must re-present a valid proof and did not (FR-004, no bypass)
  'HOST_ROLE_DENIED', // 403 — a non-primary-host attempted to promote a co-host / transfer host (FR-005, default-deny)
  'HOST_GRANT_CONFLICT', // 409 — re-transferring an already-superseded host grant (FR-005, invalid transition)
  'MEETING_INVITEE_NOT_FOUND', // 404 — unknown invitee id OR another org's (indistinguishable — tenant isolation)
  'MEETING_PASSCODE_NOT_FOUND', // 404 — no active passcode to rotate/revoke for this meeting
  'INVITEE_LABEL_TAKEN', // 409 — an invitee with this label already exists for the meeting (@@unique)
  // Feature 029 — verified party/witness identity.
  'IDENTITY_REQUIRED', // 403 — the media NO-ADMIT gate denies a credential; the meeting carries an IDENTITY_CHECK step and the subject has no standing VERIFIED record (default-deny); records identity_verification.join_denied
  // Feature 030 — tele-law privilege & evidence.
  'PRIVILEGE_NOT_PERMITTED', // 403 — a non-host privilege mark attempt (default-deny); records privilege.mark_denied
  'PRIVILEGE_ALREADY_OPEN', // 409 — a second mark-start while one interval is OPEN (one-open guard, FR-002)
  'PRIVILEGE_NOT_OPEN', // 409 — a mark-stop with no OPEN interval to close
  'SEAL_NOT_PERMITTED', // 403 — a non-host seal/unseal attempt (default-deny, FR-005)
  'SESSION_NOT_SEALED', // 409 — an unseal of a session that is not sealed
  'SEALED_SESSION_ACCESS_DENIED', // 403 — a non-host non-admin read of a sealed session's manifest (default-deny, FR-005); records privilege.seal_access_denied
  // Feature 031 — tele-therapy crisis safety.
  'CRISIS_SAFETY_REQUIRED', // 403 — the media CRISIS-READINESS gate denies a credential; the THERAPY meeting carries LOCATION/EMERGENCY_CONTACT steps and a participant has not captured both (default-deny); records crisis.readiness_blocked
  // Feature 032 — enterprise SSO + SCIM provisioning.
  'SSO_DOMAIN_ALREADY_BOUND', // 409 — a second ENABLED SsoConnection on a domain another ENABLED connection already owns (the partial unique index; FR-002)
  'SSO_LOGIN_DENIED', // 401 — a JIT SSO login refused (assertion unverified / domain mismatch / single-active-org conflict / disabled connection); records sso.login_denied, NO account side-effect
  'SSO_VALIDATION_FAILED', // 400 — the @Public SSO callback body failed Zod validation (before any logic)
  'SCIM_UNAUTHORIZED', // 401 — an invalid/missing SCIM bearer or a non-ENABLED connection on the @Public /scim/v2 surface (default-deny); records scim.request_rejected
  'SCIM_VALIDATION_FAILED', // 400 — a SCIM User/PATCH body failed Zod validation (before any logic)
  'SCIM_USER_NOT_FOUND', // 404 — a SCIM PATCH/PUT/DELETE addressed an id not owned by the bearer's connection (tenant isolation)
  // Feature 033 — AI consent & transcription.
  'AI_CONSENT_NOT_SATISFIED', // 403 — the AI-consent gate is not satisfied (AI is opt-in; default-deny); transcription/summary does not proceed; records transcription.consent_decision(BLOCKED)+blocked_no_consent
  'NO_MEDIA_SESSION', // 409 — a transcription start with no media session for the meeting
  'NO_ACTIVE_TRANSCRIPTION', // 409 — a stop with no active AI transcription to finalize
  'TRANSCRIPTION_FAILED', // 500 — the ASR/finalize failed (never a silent success); records transcription.failed
  'NO_FINALIZED_TRANSCRIPT', // 404 — a summary request with no finalized transcript to summarize
  'TRANSCRIPT_UNAVAILABLE', // 410 — the transcript media was retention-deleted / is unreadable
  'SUMMARY_UNAVAILABLE', // 410 — the summary media was retention-deleted / is unreadable
  // Feature 034 — public booking + client payment collection.
  'SLOT_TAKEN', // 409 — a concurrent reserve lost the race; the Booking.slotId @unique winner already exists (the no-double-book primitive; FR-001)
  'SLOT_NOT_OPEN', // 409 — a reserve/waitlist targeted a slot that is not in the expected OPEN/BOOKED state
  'BOOKING_PAGE_NOT_FOUND', // 404 — a public slug resolved to no PUBLISHED page (a forged/unpublished slug leaks nothing)
  'BOOKING_NOT_FOUND', // 404 — a booking/slot/page addressed by id is not visible under tenant + own-scope (default-deny)
  'BOOKING_WEBHOOK_VALIDATION_FAILED', // 400 — bad collection-webhook signature OR malformed payload; rejected before any collection logic (FR-002)
  'BOOKING_INVALID_STATE', // 409 — a no-show/late-cancel/promote against a booking not in a chargeable/cancellable state
  // Feature 035 — tele-therapy clinical documentation.
  'CLINICAL_RECORD_NOT_FOUND', // 404 — a clinical record/version addressed by id is not visible under the tenant (default-deny / cross-org; INV-3)
  'CLINICAL_BODY_DENIED', // 403 — a body read refused: a non-author without consent:manage (default-deny; INV-2); records clinical.access_denied
  'CLINICAL_INSTRUMENT_INVALID', // 422 — a SCREENING instrument id/answers failed the frozen-catalog scorer (unknown instrument / missing-or-unknown item / out-of-range; FR-001/FR-002)
  'CLINICAL_ICD10_INVALID', // 422 — an ICD-10 code outside the frozen tele-therapy catalog was supplied (FR-007/SC)
  'CLINICAL_BODY_UNAVAILABLE', // 410 — the encrypted body blob was retention-deleted / is unreadable (the contentHash + evidence survive; FR-009)
  'CLINICAL_INVALID_STATE', // 409 — an amend/code against a record not in an amendable state (e.g. RETENTION_DELETED)
  // Feature 036 — tele-law matter / case management.
  'MATTER_ALREADY_CLOSED', // 409 — a close against a matter already CLOSED (guarded transition, never coerced)
  'MATTER_CLOSED', // 409 — an exhibit-introduction / certification against a CLOSED matter (no further evidence)
  'RECORDING_NOT_CERTIFIABLE', // 409 — a §65B certify of a recording not FINALIZED with an intact contentHash (FR-005)
  'RECORDING_ALREADY_CERTIFIED', // 409 — a re-certify of a recording that already has a standing certification (FR-006; the @@unique([recordingId]) primitive)
  // Feature 037 — EDUCATION courses, cohorts & enrollment.
  'COURSE_NOT_FOUND', // 404 — a course/cohort/enrollment/completion addressed by id is not visible under tenant + HOST own-scope (default-deny / cross-org; FR-007/FR-008)
  'COURSE_CONFLICT', // 409 — a duplicate course/cohort slug, or an invalid lifecycle transition (Article XII)
  'COHORT_FULL', // 409 — an enroll over Cohort.capacity with no waitlist (capacity-bounded; FR-002)
  'COMPLETION_NOT_PASSED', // 409 — a completion certificate requested for a CohortCompletion not outcome=PASSED (NO-CERTIFICATE-BEFORE-COMPLETION; FR-005)
  // Feature 038 — in-session engagement (polls/quizzes, Q&A, reactions).
  'ENGAGEMENT_NOT_PERMITTED', // 403 — a non-host/non-assistant attempted a host engagement action (default-deny, FR-001)
  'POLL_NOT_OPEN', // 409 — a vote/close on a DRAFT/CLOSED poll (poll-lifecycle, FR-003)
  'ALREADY_VOTED', // 409 — a second vote by the same identity on a poll (one-vote-per-identity, FR-002)
  'QUESTION_NOT_OPEN', // 409 — an answer/dismiss on an already-answered/dismissed Q&A question (FR-005)
  'ALREADY_UPVOTED', // 409 — a duplicate upvote by the same identity on a question (one-upvote-per-identity, FR-005)
  'REACTION_RATE_LIMITED', // 429 — a reaction over the per-identity per-window rate limit (FR-006)
  // Feature 039 — vertical interop exports + data import.
  'INTEROP_NOT_FOUND', // 404 — an export/import job (or its selector matter/cohort) addressed by id is not visible under tenant scope (default-deny / cross-org; FR-001/FR-011)
  'INTEROP_VALIDATION_FAILED', // 422 — a malformed import CSV (empty / missing header column / over the row bound) or a missing kind-required selector (FR-006)
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];
