# VideoMeet — Product Gap Analysis

**Date:** 2026-06-20
**Method:** Multi-agent analysis over all 19 feature specs (`specs/001–019`), the constitution, and the blueprint. 19 spec-mappers → 12 independent gap-lenses (competitive, per-vertical depth, DPDP/compliance, media/platform, trust & safety, account/API security, growth/GTM, AI/vernacular, India localization, reliability/ops) → synthesis → **adversarial verification of every high-value "missing" claim against the actual specs** → completeness critic. 173 candidate gaps deduped to the themes below.

> **Read this first.** The product's *compliance and control spine* is genuinely strong and largely complete: 6-role default-deny RBAC, per-org hash-chained append-only audit, versioned consent gate, per-data-class retention + legal-hold, server-authoritative idempotent scheduling, multi-tenant isolation, contract-first API. The gaps below are **not** "the foundation is weak" — they are "the foundation is built, but (a) nothing actually carries live media yet, (b) several statutory duties dead-end at unowned seams, (c) each named vertical is thin on its differentiating workflow, and (d) the commercial + enterprise-trust surfaces that make it *sellable* are absent."

---

## The single most important finding

**Nothing carries live audio or video yet.** Every media path — A/V (004), screen-share (005), breakouts (007), recording egress (008) — sits behind a `MediaServerPort` whose default adapter computes credentials locally and **never connects to a LiveKit cluster**. The mobile client's media runtime is inert (no camera/mic capture). There is no TURN/relay for restrictive networks, and no intra-region SFU HA/failover. Until the adapter is bound to a real in-region cluster and validated end-to-end, **not one real session can run**, and every downstream media feature is unverified. This is productionization the team has acknowledged — but it is the gating item above all others.

---

## Honesty note — apparent gaps that are *intentional design*, not oversights

Verification caught these. I'm calling them out so they aren't mistaken for defects:

| "Gap" claimed | Verdict | Reality |
|---|---|---|
| Consent gate "fails open" on a misconfigured key | **Not a gap** | Deliberate, repeatedly-stated safe default: *consent not required ⇒ not blocked*. Distinct from the fail-closed *ambiguity ⇒ BLOCKED* path. |
| No step-up re-auth for *any* sensitive action | **Overstated** | 3 of 6 named actions (e.g. password/email change, recovery-code regen) **do** require fresh credential proof. The real (narrow) gap is no step-up on *admin* destructive actions. |
| No new-device / impossible-travel alerting | **Consciously deferred** in 001 | Real absence, but a recorded V2 decision, not a blind spot. Session list intentionally omits IP/geo. |
| No e-signature / document-execution | **Intentional scope-out** | Explicitly declared out-of-scope in 012/010 — still worth building for tele-law, but by design not oversight. |
| Client-pay / class-packs / payouts absent | **Intentional scope** | Billing is deliberately B2B SaaS (org→VideoMeet) only. A strategic *decision to revisit*, not a bug. |
| No PSTN/dial-in | **Deliberate** single web-link join | Real gap for no-smartphone clients, but a conscious product choice. |
| Erasure "dead-ends because 014 disowns sweeps" | **Conclusion right, reasoning partly wrong** | Erasure *does* dead-end (no executor), but an out-of-band per-subject command path is partially modeled — the orchestrator is what's missing. |

Everything below is **genuinely missing** (verified) unless tagged otherwise. Legend: severity `CRIT/HIGH/MED` · effort `S/M/L/XL` · `ACK` = team already lists it as deferred/V2.

---

## 1. Media-plane productionization *(go-live gate)*

| Gap | Sev | Eff | Owns | |
|---|---|---|---|---|
| Live SFU integration unproven — entire media plane is an inert mock | CRIT | XL | 004 | ACK |
| Mobile native media runtime inert — no camera/mic/SFU on device | CRIT | XL | 004 | ACK |
| TURN/relay for restrictive (court/clinic/school) networks unbuilt | CRIT | L | 004 | ACK |
| No intra-region SFU high-availability / failover (single-node = outage = every participant dropped) | HIGH | L | 004 | new |
| Simulcast/SVC ladders & per-mode encoding profiles asserted but never configured/validated | MED | M | 004 | ACK |
| Cloud recording is unbounded — no storage quota, max-duration, or graceful stop-on-full | MED | M | 008 | new |

---

## 2. DPDP / regulated-compliance backbone *(statutory go-live blockers)*

The product sells "compliance-posture-first," yet several DPDP duties have **no owner**:

| Gap | Sev | Eff | Owns | |
|---|---|---|---|---|
| On-demand data-principal **erasure has no executor** — the seam routes 012→014→010 and dead-ends (DPDP s.12) | CRIT | L | new orchestrator | ACK |
| No **personal-data breach notification** workflow (Board + affected principals, DPDP s.8(6)) | CRIT | L | new | new |
| No **verifiable parental consent / age-gating** for under-18s (DPDP s.9) — blocks education + minors in therapy | CRIT | L | 012 | ACK |
| No unified **data-principal rights portal** (access/correction/erasure/withdrawal) with identity verification | CRIT | XL | 014 | new |
| No **grievance-officer / DPO** designation or redressal workflow (DPDP requirement) | HIGH | M | 014 | new |
| No **ROPA** / sub-processor register / processing-agreement records | HIGH | M | new | new |
| Cross-border egress is an *unenforced* "in-region" assertion — porous at the integrations/calendar/webhook edge | HIGH | M | 019 | new |
| Retention deletion has **no proof-of-deletion**; audit log is the one unbounded, never-auto-deleted table | HIGH | M | 014/009 | ACK |
| Consent record doesn't capture *presented locale* / stronger acknowledgment provenance | MED | S | 012 | new |

---

## 3. In-meeting moderation, safety & access hardening *(table-stakes, cheap, high-leverage)*

Every competitor ships these; here they're safety/confidentiality issues, not conveniences:

| Gap | Sev | Eff | Owns |
|---|---|---|---|
| No **host force-mute / remove-eject** — a participant leaking private/privileged audio cannot be stopped by anyone | HIGH | M | 004 |
| No **hand-raise / request-to-speak** queue (also an a11y participation affordance) | HIGH | M | 004 |
| No participant **abuse-reporting / flag-to-staff** path | HIGH | M | 006 |
| No **meeting passcode / per-invitee link binding** (anti-leak, anti-impostor) | HIGH | M | 002 |
| Guest re-admission/reconnect **doesn't re-prove identity** (room-lock / queue bypass) | HIGH | M | 003 |
| No **co-host / promote-to-host / host-transfer** (host drops → room is unmanageable) | HIGH | M | 004 |
| No waiting-room messaging (host "running late" note) | MED | M | 003 |
| No observer/presence disclosure to parties in the main room | MED | S | 004 |

---

## 4. Account & API security hardening

| Gap | Sev | Eff | Owns |
|---|---|---|---|
| Webhook delivery has **no SSRF guard** (admin can point a subscription at `169.254.169.254`) or signed-timestamp replay window | HIGH | M | 019 |
| No **anti-bot throttling** on unauthenticated endpoints (sign-up, reset, MFA, guest join, lobby) | HIGH | M | 001 |
| No step-up re-auth on **admin destructive** actions (narrowed from the overstated claim) | HIGH | M | 001 |
| No account-takeover protection: device management, session-revoke-all (new-device alerting consciously deferred) | HIGH | M | 001 |
| Rate limiter is **in-memory, per-instance** — evaporates on scale-out | MED | M | 019 |
| No file content-sniffing (declared-vs-actual MIME) / sandboxed-preview hardening | MED | M | 010 |
| No secrets / encryption-key **rotation lifecycle** or leaked-credential incident workflow | MED | L | new |
| No **watermarking / DLP** on confidential recordings, shares, files (verified absent) | MED | L | 008 |
| No **E2EE option** for the most sensitive sessions | MED | L | 004 |

---

## 5. Operational readiness — backup/DR, deploy, observability, lifecycle

Foundational productionization that **nothing owns**:

| Gap | Sev | Eff | Owns |
|---|---|---|---|
| No **backup / DR / RPO-RTO** for the hash-chained source of truth (an uncoordinated restore silently breaks the audit chain + orphans contentHash/signed-URL refs) | CRIT | L | new |
| No **zero-downtime / graceful-drain** deploy for live sessions | HIGH | L | new |
| No **SLO alerting** on sweepers/webhooks/token-mint despite "missed-tick = P0" | HIGH | M | new |
| No incident management, **status page, uptime SLA**, or on-call | HIGH | L | new |
| No org/tenant **offboarding lifecycle** or full data-export package | HIGH | L | 014 |
| No **continuous tenant-isolation** verification (only per-feature manual specs) | HIGH | M | new |
| No feature flags / canary / per-tenant staged rollout (only process-wide env booleans) | MED | M | new |
| Support diagnostics has a redaction profile but no consented, expiring, scoped access grant | MED | M | 014 |
| No staging/pre-prod environment or config/migration promotion path | MED | M | new |
| Public API has no versioning/deprecation policy for external developers | MED | M | 019 |

---

## 6. Accessibility & vernacular intelligence

The product brands itself **WCAG 2.2 AA + vernacular-first** — yet:

| Gap | Sev | Eff | Owns |
|---|---|---|---|
| No **live captions / real-time transcription** — a deaf client literally cannot follow a session (also clinical/legal record) | HIGH | XL | new (004) |
| Locale **hard-capped at en+hi** with no registry/extensibility for the regional languages the FRs repeatedly name | HIGH | L | new + surfaces |
| Live-meeting **screen-reader / keyboard** operability unspecified beyond control buttons | MED | L | 004 |
| Indian locale formatting (en-IN/hi-IN, DD/MM, lakh/crore) not applied | MED | S | shared |
| **Devanagari/regional-script rendering** in generated PDFs/emails unverified | MED | M | 013 |
| No **AI-processing consent + in-region governance** prerequisite for any content AI | HIGH | L | 012 |
| No **AI post-session summary / SOAP-note drafting** — the practitioner's actual deliverable | HIGH | L | new |

---

## 7. Tele-law vertical depth *(named vertical, structurally case-agnostic & evidentiarily thin)*

| Gap | Sev | Eff |
|---|---|---|
| No **attorney-client privilege** markers / privilege-aware recording exclusion (a privileged sidebar lands in the discoverable recording — malpractice-grade) | CRIT | L |
| No **verified identity** of parties/witnesses — admission is a self-claimed display name | CRIT | L |
| No **exhibit / evidence** presentation, marking & sequential numbering | HIGH | L |
| No **witness / oath** administration, sequestration, or testimony markers | HIGH | M |
| No **Matter / Case** entity — meetings & files are case-agnostic | HIGH | L |
| Legal-hold ops don't scale: no discovery, listing, or bulk-place | HIGH | L |
| No **sealed / in-camera** session construct beyond generic room lock | HIGH | M |
| Recording lacks "true & accurate record" / **§65B-style certification** | HIGH | M |
| No **e-signature** / document-execution ceremony (intentional scope-out) | HIGH | L |
| No **interpreter / translator** language channel | HIGH | L |

---

## 8. Tele-therapy clinical depth *(this is the seeded MVP vertical — the clinical substrate is absent)*

| Gap | Sev | Eff |
|---|---|---|
| No **risk / crisis-safety protocol** (suicidality escalation, emergency contact, duty-to-warn) — therapist facing an acute-risk client has zero in-product support | CRIT | L |
| No **clinical intake / screening** engine (PHQ-9, GAD-7) — yet 011 *enforces* an INTAKE required step with nothing behind it | CRIT | XL |
| No **clinical documentation**: SOAP/progress notes, treatment plans, diagnosis coding | CRIT | XL |
| No **patient physical-location capture** (telemedicine emergency requirement) | HIGH | S |
| No **secure between-session** clinician-client messaging | HIGH | L |
| No **India Telemedicine-Guidelines / ABDM-ABHA** alignment | HIGH | XL |
| No **e-prescription** capability (India Rx rules) | HIGH | L |
| No AI chat moderation / self-harm detection in chat | HIGH | L |
| Per-patient erasure/access doesn't reach recordings on consent withdrawal | HIGH | M |

---

## 9. Engagement & scale — education + fitness *(platform models only a single symmetric meeting)*

| Gap | Sev | Eff |
|---|---|---|
| No **webinar / large-broadcast** mode (panelists vs view-only) and no scale model | HIGH | XL |
| No **course / curriculum / cohort / enrollment** structure above a single meeting | HIGH | XL |
| No live **polls / quizzes / Q&A** during a session (verified absent) | HIGH | L |
| No **whiteboard** / collaborative annotation on shared content | MED | L |
| No **music / system-audio sharing** or high-fidelity audio mode for live fitness classes | HIGH | L |
| No **real-time reactions / emoji** feedback | MED | M |
| No assignments / submissions / gradebook / proctored assessment | MED | XL |
| No multi-instructor / TA role split | MED | L |
| No structured breakout activities / broadcast-to-all / call-for-help | MED | M |
| Certificate has no credit value, expiry, or pass/grade | MED | M |

---

## 10. Monetization, booking & growth *(what makes it sellable)*

| Gap | Sev | Eff |
|---|---|---|
| **GST-compliant invoicing** absent (CGST/SGST/IGST split, sequential numbering, credit notes, e-invoicing/IRN) — current flat-18% invoice can't support input-tax-credit; legal blocker for charging *any* Indian B2B customer | CRIT | L |
| No **payment collection from end-clients** / booking-time payment — practitioner can't get paid through the platform (intentional scope, strategic to revisit) | HIGH | XL |
| No **public bookable scheduling page** (Calendly-style) + booking/enrollment/waitlist layer | HIGH | XL |
| No client-commerce model: **class packs/credits, drop-in, recurring memberships** | HIGH | XL |
| No India payment depth: **UPI/netbanking/wallets + autopay (eNACH/UPI-AutoPay mandates)** | HIGH | L |
| No **SMS/WhatsApp** channel — email-only is wrong for India, *and no participant phone is captured* (the reminder path is structurally broken) | HIGH | L |
| No **self-serve org signup & onboarding** wizard (activation funnel) | HIGH | L |
| No **dunning / failed-payment recovery** or payment-method self-management | HIGH | L |
| No in-product upsell/paywall, coupons/referrals, self-serve cancel/reactivate | MED | M |
| No **no-show / late-cancel policy enforcement** (only detection) | MED | M |
| No feedback / NPS / rating capture (delivery only, into a void) | MED | M |
| Recordings can't be published to clients as a **VOD / lecture library** | MED | L |

---

## 11. Meta-gaps the feature lenses missed *(surfaced by the completeness critic)*

These are *categories*, each a strategic blocker for the institutional/regulated buyer:

1. **Legal/contractual trust surface** — no in-product, versioned, signable **ToS / Privacy Policy / DPA / SLA / MSA**, no **Trust Center** / security-questionnaire pack (SOC2/ISO27001 posture, VAPT reports). *This is the #1 procurement gate — a hospital or law-firm legal team blocks the deal before any runtime DPDP control matters.* (Note: "no ROPA" in §2 is the *internal* register; the customer-facing **DPA** is the actual sales blocker.)
2. **Enterprise SSO/SAML/OIDC + SCIM provisioning** — only JWT+TOTP local accounts exist. Universities, hospital networks, and law firms won't adopt a tool needing separate passwords + manual offboarding. Arguably a harder institutional go-live blocker than several P0s above.
3. **Unit economics / COGS of a media product** — SFU egress + TURN bandwidth + recording storage + AI inference are per-minute costs that can exceed flat seat pricing. **No per-tenant cost attribution, no usage metering.** A bandwidth-heavy product on flat-seat plans is an unbounded-loss design.
4. **Single-region / single-currency lock-in** — INR-only, Asia/Kolkata default, DPDP-only (all confirmed in schema). The constitution's "HIPAA/GDPR additive overlay" is asserted but **structurally impossible** without multi-region residency + jurisdiction-routing. Caps the product at one country.
5. **Vertical systems-of-record interop** — FHIR/ABDM (therapy), LTI 1.3/LMS (education), practice-management/DMS (law). 019 is a generic API + a *mocked* calendar port. *Plus* no **data-import/migration-in** tooling — every tenant starts empty (the switching-cost barrier that keeps tenants empty).
6. **Cross-feature journey discontinuity** — the 19 features are siloed. No **persistent end-client home** (a patient/client re-enters as an ephemeral self-claimed guest every meeting), and the reminder path is broken (email-only, no phone). Even where individual features "ship," the discovery→book→remind→join→deliver→pay→follow-up journey has structural breaks.
7. **No continuous verification discipline** — zero automated **accessibility (axe)** tests despite binding WCAG 2.2 AA; no continuous **tenant-isolation** property testing; no **security/load/chaos** gates. Nothing prevents the gaps above from silently regressing once built.
8. **Sales/GTM deal-desk reality** — the monetization story is all self-serve/PLG, but regulated verticals are sold sales-assisted (custom quotes, annual/PO billing, sandbox POC tenants, reseller channels).
9. **Human ops / customer-success layer** — no in-product help, no consented/audited support impersonation ("log in as"), no CSAT/NPS, no in-app announcements/changelog.

---

## What I'd build first — sequenced

**P0 — can't run or sell a real session (do before any pilot)**
1. Bind & validate the **live SFU** end-to-end (004) + **TURN** for restrictive networks. *Nothing else matters until this works.*
2. **Backup/DR + RPO/RTO** for the audit chain & object store (cheap to spec, catastrophic if absent).
3. **Erasure orchestrator** + **breach-notification** workflow + **data-principal rights portal** (DPDP statutory).
4. **GST-compliant invoicing** (legal blocker for charging Indian B2B).
5. **SMS/WhatsApp channel + capture participant phone** (the reminder path is currently broken).
6. **Customer-facing DPA / ToS / Trust Center** (the procurement gate).

**P1 — needed to actually win the named verticals + institutional deals**
7. In-meeting moderation pack: **force-mute/eject, hand-raise, abuse-report, passcode/link-binding, co-host** (all M-effort, table-stakes).
8. **Verified party identity** + **attorney-client privilege exclusion** (tele-law) · **crisis-safety protocol** + **patient location** (tele-therapy) — the CRIT vertical items.
9. **Enterprise SSO/SAML/OIDC + SCIM**.
10. **Live captions / transcription** (a11y + clinical/legal record) and **AI summary/SOAP drafting** (behind AI-consent governance).
11. **Public booking page + booking-time client payment + UPI/autopay** (the practitioner-gets-paid rail).
12. **Mobile native media runtime** (clients overwhelmingly join from phones).

**P2 — depth, scale & growth**
13. Vertical workflow engines: clinical intake/notes, exhibit/matter management, course/cohort/enrollment, class-packs/memberships.
14. Engagement: **polls/quizzes, whiteboard, reactions, webinar/broadcast mode, music audio**.
15. Vertical interop (FHIR/ABDM, LTI/LMS, DMS) + **data-import/migration-in**.
16. Multi-region / multi-currency architecture (unlocks GDPR/HIPAA markets); **usage metering + per-tenant COGS attribution**.
17. Continuous **a11y / tenant-isolation / security** test gates; **SSO-grade ops** (status page, SLO alerting, staging, feature flags).

---

*Generated by an adversarially-verified multi-agent analysis. Per-spec internal gaps (e.g. 017 branding asset-lifecycle/favicon/version-rollback, 018 analytics erasure-residue/re-identification-by-composition, 019 webhook-contract/OAuth-token-revocation) are available in the full workflow output if you want to drill into any single feature.*
