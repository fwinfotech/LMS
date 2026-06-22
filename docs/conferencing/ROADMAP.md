# VideoMeet — Gap-Closure Build Roadmap (020+)

Source: [GAP-ANALYSIS.md](GAP-ANALYSIS.md). Governance: inherits the existing
[constitution](.specify/memory/constitution.md) (Articles I–XX) unchanged — no new constitution.
Method: per-feature spec-kit loop (`specify → plan → tasks → implement`) on a `NNN-slug` branch,
full gate green (`pnpm -r typecheck lint build` + `pnpm -r test`), merge `--no-ff`, one safety-invariant
test per feature. Strict priority order **P0 → P1 → P2**, dependency-aware within each tier.

**Live-infra reality (same pattern as the existing 19 features):** items needing real third-party
infra (LiveKit SFU/TURN, AWS backup/DR, GST e-invoicing GSP, SMS/WhatsApp gateways, real IdP) are built
**behind the established adapter/port pattern with mocked/fallback boundaries** and full tests;
live-infra validation is an explicit follow-up, never silently skipped. Items that are *purely* infra/ops
with no meaningful app-code slice are written as **spec-only** and flagged.

Status legend: `BUILD` = code feature this run · `SPEC` = spec-only (infra/ops, implement-deferred) ·
`✅` = shipped & merged.

## P0 — go-live blockers (legal / cannot-run / cannot-charge)

| # | Branch / folder | Implements | Articles (review checklist) | Depends on | Status |
|---|---|---|---|---|---|
| 020 | `020-subject-data-erasure` | Subject-data registry (each PII module registers export+erase providers) + **erasure orchestrator** fanning crypto-shred/pseudonymize across recordings/files/chat/attendance/profile; DPDP s.12. Closes the verified unowned-erasure seam. | IV, VIII, IX, XIV, VII | 008/010/006/013/001/009 (existing) | BUILD |
| 021 | `021-data-principal-rights` | **Rights-request portal**: access / correction / erasure / withdrawal request lifecycle (intake→verify-identity→fulfil→close), server-authoritative SLA timers, append-only request log. Builds on 020. | IV, VIII, IX, X, XIV | 020, 012, 016 | BUILD |
| 022 | `022-breach-notification` | Personal-data **breach workflow** (DPDP s.8(6)): intake → affected-cohort derivation → Board + principal notification → append-only breach record. | IV, XIV, X, XIII | 016, 009 | BUILD |
| 023 | `023-consent-minors-provenance` | **Verifiable parental consent / age-gating** (DPDP s.9) + presented-locale & stronger acknowledgment provenance on consent records. Extends 012. | VIII, IV, II | 012 | BUILD |
| 024 | `024-gst-invoicing` | **GST-compliant invoicing**: CGST/SGST/IGST split by place-of-supply, gap-free sequential numbering, credit notes, e-invoicing/IRN adapter (mock). Extends 015. | IX, XII, XIV, XVII | 015 | BUILD |
| 025 | `025-multichannel-notifications` | **SMS/WhatsApp** delivery adapters (no-live-send) + capture participant **mobile contact**; fixes the email-only broken reminder path. Extends 016/002. | X, XII, III | 016, 002 | BUILD |
| 026 | `026-legal-agreements` | **Trust surface**: versioned ToS / Privacy / DPA as in-product signable artifacts + org acceptance records (append-only) + Trust-Center content. The procurement gate. | VIII, XIV, VI | 001, 012 | BUILD |
| — | `0xx-live-media-prod` | Live SFU bind + **TURN/relay** + intra-region **SFU HA/failover** validation. Needs a real LiveKit cluster — codeable slice = MediaServerPort health probe + SFU-restart reconnect; rest is ops. | I, X, XIII | 004 | SPEC |
| — | `0xx-backup-dr` | Backup / DR / RPO-RTO for the hash-chained audit + object store; restore-consistency check. Mostly ops; codeable slice = backup-integrity verify job. | XIV, XVI | 009 | SPEC |

## P1 — win the verticals + institutional deals

| # | Branch / folder | Implements | Depends on | Status |
|---|---|---|---|---|
| 027 | `027-moderation-controls` | Host **force-mute / remove-eject**, **hand-raise / request-to-speak** queue, participant **abuse-reporting** to staff. Control-plane authoritative; media effects via adapter. | 004/003/006 | BUILD |
| 028 | `028-meeting-access-hardening` | Meeting **passcode + per-invitee link binding**; guest **reconnect re-proof**; **co-host / promote / host-transfer**. | 002/003/004 | BUILD |
| 029 | `029-verified-identity` | **Verified party/witness identity** (document/OTP check adapter) gating admission for legal/therapy templates. | 003/011/001 | BUILD |
| 030 | `030-privilege-and-evidence` | Attorney-client **privilege markers + privilege-aware recording exclusion** (pause/segment); sealed/in-camera session construct. | 008/007 | BUILD |
| 031 | `031-crisis-safety` | Tele-therapy **risk/crisis protocol** (escalation, emergency contact, **patient physical-location** capture, duty-to-warn record). | 003/011 | BUILD |
| 032 | `032-sso-scim` | **SSO (SAML/OIDC)** + **SCIM** provisioning behind an IdP adapter (mock IdP); JIT + group→role mapping; tenant session policies. | 001 | BUILD |
| 033 | `033-ai-consent-and-transcription` | **AI-processing consent + in-region governance** gate, then **live captions/transcription** (adapter) + **AI post-session summary / SOAP draft** (adapter). | 012/004/006 | BUILD |
| 034 | `034-booking-and-payments` | **Public bookable scheduling page** + booking/waitlist; **client-pay at booking** + **UPI/autopay (eNACH)** via Razorpay adapter (mock); no-show/late-cancel fee policy. | 002/015 | BUILD |
| — | `0xx-mobile-native-media` | Wire `@livekit/react-native` device capture, permissions, CallKit/ConnectionService. Needs a Mac/device build. | 004/mobile | SPEC |

## P2 — depth, scale & growth

| # | Branch / folder | Implements | Status |
|---|---|---|---|
| 035 | `035-clinical-documentation` | Intake/screening engine (PHQ-9/GAD-7/PAR-Q), SOAP/progress notes, treatment plans, diagnosis coding. | BUILD |
| 036 | `036-matter-management` | Tele-law **Matter/Case** entity, exhibit lifecycle + marking, oath/testimony markers, §65B-style record certification, legal-hold-at-scale. | BUILD |
| 037 | `037-courses-enrollment` | Course / cohort / enrollment structure above a single meeting; certificate credit/expiry/grade. | BUILD |
| 038 | `038-engagement` | Live **polls / quizzes / Q&A**, **reactions/emoji**, hand-raise scoring, structured breakout activities. (Whiteboard / webinar-broadcast / music-audio need live media — slice + flag.) | BUILD |
| 039 | `039-interop-and-import` | Vertical interop adapters (FHIR/ABDM, LTI/LMS, DMS) + **data import / migration-in** tooling. | BUILD |
| 040 | `040-money-multi-currency-metering` | Multi-currency, usage-metering + per-tenant COGS attribution, dunning, upsell/coupons. | BUILD |
| 041 | `041-quality-gates` | Continuous **accessibility (axe)**, **tenant-isolation property**, and security regression test gates wired into the gate. | BUILD |

## Cross-cutting carried in every feature (from Articles I–XX)
Tenant isolation (VII) · default-deny authz (VI) · append-only audit for trust-relevant changes (XIV) ·
consent/entitlement gating (VIII) · server-authoritative idempotent scheduling (X, XII) · strict TS +
boundary validation (XVII) · en+hi i18n + WCAG 2.2 AA (cross-cutting) · contract-first OpenAPI +
generated client only (XI, XIX) · tests incl. ≥1 named safety-invariant (XV).

> Honest scope note: this is ~22 features, several XL and several behind mocked live-infra. They are
> built **one at a time, gate-green and merged**, in this order. The run ships as many verified features
> as its runway allows; everything not reached is listed as a follow-up in the final report — never
> silently dropped.
