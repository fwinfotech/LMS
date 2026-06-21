# Feature Specification: Versioned Legal Agreements & Trust Center

**Feature Branch**: `026-legal-agreements`

**Created**: 2026-06-20

**Status**: Draft

**Input**: "Trust surface: versioned, in-product, signable legal agreements (Terms of Service / Privacy Policy / DPA), distinct from per-meeting consent. An organization formally ACCEPTS a specific version of an agreement; acceptances are append-only and version-pinned (the procurement gate). Plus a read-only Trust-Center content surface."

## Overview

This feature makes an organization's acceptance of the platform's (or a niche-specific) **legal agreements** — Terms of Service, Privacy Policy, and a Data Processing Agreement (DPA) — a **provable, versioned, append-only** record: the **procurement gate** a regulated buyer's legal/compliance team must clear before adoption. It is **org-level** and distinct from two existing, untouched mechanisms: (a) feature 001's per-ACCOUNT signup `TermsAcceptance` (an individual ticking the platform terms at signup, gated on the platform terms version), and (b) feature 012's per-MEETING/per-subject **consent** (a data principal accepting a versioned notice before joining a session). Legal agreements answer a different question: *"Has THIS ORGANIZATION, through an authorized signatory, formally accepted the EXACT version of the Terms / Privacy Policy / DPA that governs its use of the platform — and can we prove which version, by whom, and when, immutably?"*

It **owns** org-level legal agreements end to end and **mirrors the consent versioning + append-only pattern** (feature 012) deliberately: a logical **agreement** (org-scoped, typed TOS/PRIVACY/DPA/OTHER) under which **immutable versions** are published (a localized body, a monotonic version, an effective-from time); an **append-only acceptance** record pinning an organization's acceptance to an **exact version**; and a read-only **Trust Center** surface exposing the currently-effective agreements. It is a **new, sibling module** — it extends no consumer and introduces no dependency cycle.

The behavior is governed by the constitution: **compliance posture first** (Article IV — versioned agreements with an immutable acceptance trail are the DPDP/procurement baseline), **privacy & consent are first-class / append-only records** (Article VIII — an acceptance is versioned, timestamped, and never edited or deleted), **tamper-evident audit** (Article XIV — every agreement lifecycle event and acceptance is written to the hash-chained audit log via the shared recorder, and acceptances share the same append-only DB enforcement), **multi-tenant isolation** (Article VII — an agreement and every acceptance are org-scoped; one organization can never read, edit, accept, export, or audit another's), **default-deny authorization** (Articles I/VI — authoring/versioning/retiring/accepting are Owner/Admin-only, MFA-gated; Auditors are strictly read-only), **niche-aware, accessible, localized content** (Article II — agreement bodies are i18n keys with optional per-locale overrides), and **contract-first / generated clients** (Articles XI/XIX — a single API contract; UI consumes the generated client only).

This specification defines the **behavior** of legal agreements. It **owns**: the **versioned legal agreement** (org-scoped, typed, versioned body with an effective-from time), the **append-only org acceptance** (which agreement version the org accepted, by whom, when, with an optional signatory name/title and a correlation id), the **acceptance evidence** (list + export), and the **read-only Trust Center content surface**. It **does NOT** own: the platform **account-signup terms** (feature 001 `TermsAcceptance` — left untouched), the per-meeting/per-subject **consent** model and join gate (feature 012), the **audit hash chain / append-only trigger mechanism** (feature 009 — consumed: this feature creates the `legal_agreement_acceptance` table that 009's trigger template binds to, and emits through 009's unchanged recorder), the **identity/role/tenant** model (feature 001 — consumed), and any **e-signature / external document-management** integration (out of scope; the acknowledgment + immutable record is the evidence mechanism).

### Scope

- **Versioned legal agreement (org + type scope)** — an organization authors **legal agreements**, each a **named** document **typed** TOS / PRIVACY / DPA / OTHER, identified by a stable per-org **key**, carrying immutable **versions** (a **localized body** i18n key + optional per-locale overrides, a **monotonic version**, an **effective-from** time). A new version is a **new immutable version** of the same logical agreement (the prior version is retained for evidence, never edited in place). Agreements are **org-scoped**.
- **Append-only org acceptance (the procurement gate)** — an authorized Owner/Admin records the organization's **acceptance** of a **specific agreement version**. The acceptance names the **accepting account** (the signatory), the **exact agreement + version**, an **optional signatory name/title**, the **timestamp**, and the **correlation id**. Acceptances are **append-only and immutable** (DB-enforced via the 009 trigger template, which binds when this feature creates the `legal_agreement_acceptance` table) — never edited or deleted; a re-acceptance (e.g. of a new version) is a **new** record.
- **Version pinning / fresh acceptance on a new version** — an acceptance is **version-pinned**. When a new version becomes the **currently-effective** version, a prior acceptance of an older version no longer represents acceptance of the current agreement; a **fresh acceptance** of the new effective version is required to re-establish the org's current standing. The system can show **which version is currently effective** and **whether the org has accepted it**.
- **Retire** — an agreement can be **retired** (no longer offered for new acceptance); prior versions and acceptances are **retained forever** for evidence. Retire is **idempotent**.
- **Evidence — immutable, exportable** — acceptances are **exportable as evidence** (CSV/JSON): a compliance reviewer can see **exactly which agreement version the org accepted, by whom, and when**. Every lifecycle event and acceptance is **emitted through the shared, unchanged audit recorder** (hash-chained by 009) with a **PII-free** payload.
- **Trust Center (read-only content surface)** — a **public, unauthenticated** read surface exposes an organization's **currently-effective published agreements** (type, name, version, effective-from, localized body) so a prospective buyer or a data principal can read the org's TOS/Privacy/DPA in product. It is content-only — it never reveals acceptances or any other org data.
- **Authorization, attribution & tenancy** — authoring/versioning/retiring/accepting are **Owner/Admin** actions (least privilege, MFA-gated); **Auditors are strictly read-only** over agreement evidence. Every agreement, version, and acceptance is **attributed** and **scoped to its owning organization** (enforced at the data-access layer).

### Out of Scope

- **Account-signup platform terms (feature 001 `TermsAcceptance`)** — an individual accepting the platform terms at signup, gated on `env.termsCurrentVersion`, is owned by feature 001 and **left untouched**. This feature is ORG-level, not account-level.
- **Per-meeting / per-subject consent and the join gate (feature 012)** — capturing a data principal's versioned consent before a session and the default-deny join gate are owned by feature 012. This feature does not gate joins.
- **The audit hash chain / append-only trigger mechanism / evidence-pack composition (feature 009)** — consumed: this feature **creates** the `legal_agreement_acceptance` table (so 009's trigger template binds), **emits** events through 009's unchanged recorder, and adds its own append-only DO-block; it does not own the chain.
- **E-signature / external document-management / rich legal-document workflow** — the acknowledgment + immutable record is the evidence mechanism; an external e-signature ceremony is out of scope.
- **A cross-org platform-default agreement library, a join-time enforcement gate, and the web/admin UI** — DESCOPED FOLLOW-UPS (named in plan.md), not silently dropped.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Author and version a legal agreement (Priority: P1)

An organization's admin authors a **DPA** as agreement v1, later publishes **v2** (a new clause), and can retire an obsolete agreement. Prior versions are retained for evidence; versions are monotonic.

**Independent Test**: Seed an org; author an agreement (+v1); publish v2 (effective); confirm v1 is retained and the catalog shows the currently-effective version; confirm a non-monotonic publish (<= latest) → 409; confirm retire is idempotent.

**Acceptance Scenarios**:
1. **Given** an admin, **When** they author a TOS agreement with v1, **Then** an agreement + an immutable v1 are created and audited (`legal.agreement_published` + `legal.version_published`).
2. **Given** an existing agreement, **When** the admin publishes v2 with a strictly greater version, **Then** an immutable v2 is added (v1 retained) and `legal.version_published` is emitted.
3. **Given** an existing agreement at v2, **When** the admin attempts to publish v2 (or lower), **Then** the request is refused 409 LEGAL_AGREEMENT_VERSION_CONFLICT.
4. **Given** an agreement, **When** the admin retires it, **Then** its status becomes RETIRED (idempotent — a re-retire is a no-op) and `legal.agreement_retired` is emitted; prior versions/acceptances are retained.

### User Story 2 - Accept a specific agreement version (the procurement gate) (Priority: P1)

An admin formally accepts the org's currently-effective DPA version. The acceptance is **append-only** and **version-pinned**. When the org later publishes a new effective version, the old acceptance no longer represents current standing and a **fresh acceptance** is required.

**Independent Test**: Author agreement v1 (effective); accept it → an append-only acceptance pinned to v1; publish v2 (effective); confirm the org's current standing now requires a fresh v2 acceptance; accept v2 → a new pinned acceptance; confirm a raw UPDATE/DELETE on the acceptance is refused.

**Acceptance Scenarios**:
1. **Given** an effective agreement version, **When** the admin accepts it, **Then** an immutable acceptance pinned to that exact version is created (accepting account, optional signatory name/title, timestamp, correlation id) and `legal.accepted` is emitted with a PII-free payload.
2. **Given** an accepted v1 and a newly effective v2, **When** the org's standing is evaluated, **Then** v1 no longer satisfies current standing and a fresh v2 acceptance is required.
3. **Given** any acceptance, **When** an UPDATE or DELETE is attempted at the DB layer, **Then** it is refused (append-only); a change is a new record.
4. **Given** an agreement with no currently-effective version, **When** an accept is attempted, **Then** it is refused 409.

### User Story 3 - Evidence and Trust Center (Priority: P2)

A compliance reviewer exports the org's acceptances (CSV/JSON) as evidence. A prospective buyer reads the org's currently-effective agreements via the public Trust Center.

**Independent Test**: Record acceptances across versions; export → newest-first rows naming the exact version; confirm the @Public Trust-Center GET returns the currently-effective published agreements with no auth and excludes retired/future-dated versions; confirm tenant isolation (org B sees only its own).

**Acceptance Scenarios**:
1. **Given** acceptances across versions, **When** a reviewer exports, **Then** each row unambiguously identifies the exact version, accepting account, and timestamp; the export carries no auth-leaking or cross-tenant data.
2. **Given** an org with published agreements, **When** an unauthenticated client reads the Trust Center for that org, **Then** it receives the currently-effective published agreements (type, name, version, effective-from, localized body) and nothing else.

### Edge Cases
- A future-dated version does not become the currently-effective version until its effective-from passes.
- A foreign org id on any admin surface → 404 (indistinguishable from nonexistent).
- An Auditor can read the catalog/acceptances/export but can author/version/retire/accept nothing.
- An accept payload's signatory name/title is PII and is NEVER copied into an audit payload.

## Requirements *(mandatory)*

- **FR-001**: An org authors a typed (TOS/PRIVACY/DPA/OTHER), key-stable, org-scoped legal agreement; one logical agreement per (org, key).
- **FR-002**: A version is immutable, monotonic per agreement, carries a localized body (i18n key + optional per-locale overrides) and an effective-from time; the prior version is never edited in place.
- **FR-003**: The currently-effective version is the greatest version whose effective-from <= now.
- **FR-004**: An org acceptance pins to an exact agreement version, names the accepting account + optional signatory name/title + timestamp + correlation id, and is append-only/DB-immutable.
- **FR-005**: A new effective version requires a fresh acceptance to re-establish current standing; a prior acceptance is retained, never invalidated by deletion.
- **FR-006**: Retire is idempotent; prior versions/acceptances are retained forever.
- **FR-007**: Acceptances are exportable (CSV/JSON), newest-first; the export is org-scoped and PII-safe at the audit layer.
- **FR-008**: A public Trust-Center read surface exposes only the currently-effective published agreements for one org.
- **FR-009**: Authoring/versioning/retiring/accepting require Owner/Admin (MFA-gated); reads require Owner/Admin/Auditor; Auditors are read-only.
- **FR-010**: Every lifecycle event and acceptance emits through the shared audit recorder (hash-chained, PII-free payload).
- **FR-011**: All agreements/versions/acceptances are org-scoped; cross-tenant access is impossible (404 for foreign ids).

## Success Criteria *(mandatory)*

- **SC-001**: An acceptance is provably append-only — a DB UPDATE/DELETE is refused.
- **SC-002**: An acceptance unambiguously identifies the exact accepted version (version-pinned).
- **SC-003**: A non-monotonic version publish is refused (409).
- **SC-004**: An Auditor (and any non-Owner/Admin) cannot mutate any agreement surface.
- **SC-005**: Org B can never read/accept/export/audit org A's agreements (404).
- **SC-006**: Every legal.* mutation is hash-chained and PII-free.
- **SC-007**: The Trust Center returns only currently-effective published agreements for the requested org.