# Phase 1 — Data Model: Consent, Notices & Acknowledgments (012)

**Branch**: `012-consent` | **Date**: 2026-06-12 | **Spec**: [spec.md](./spec.md) ·
[research.md](./research.md)

**Additive only.** Three new models + two new enums + back-relations on `Organization`.
**No feature-001…011 model is altered.** The recording/files/templates gate interfaces
and models are **not reshaped** — only their DI bindings are repointed (see
[contracts/port-adapters.md](./contracts/port-adapters.md)). `Meeting.requiredSteps`,
`MeetingTemplate.config.consentNoticeKey`, and `File.consentGateOutcome` already exist
(002/011/010) and are **consumed/populated**, not changed.

Source of truth for the schema lives in
`packages/database/prisma/schema.prisma`; the connection URL is in `prisma.config.ts`
(Prisma 7). The append-only enforcement for `consent_record` is the **trigger template
feature 009 already authored** in `prisma/migrations-extra/append_only.sql` (lines
48–63), which **binds automatically** once this feature creates the table.

---

## §1 — Enums (additive)

```prisma
/// Feature 012 — the consent decision recorded immutably for one (subject, version).
/// A change of mind is a NEW record (append-only); the LATEST governs enforcement.
enum ConsentDecision {
  ACCEPT
  DECLINE
  WITHDRAW
}

/// Feature 012 — the logical policy lifecycle. RETIRED = no longer required for new
/// joins; prior versions + acceptances are retained forever for evidence.
enum ConsentPolicyStatus {
  ACTIVE
  RETIRED
}
```

`TemplateVertical` (LEGAL | THERAPY | EDUCATION | FITNESS — feature 011) and
`AuditActorType` (ACCOUNT | GUEST | SYSTEM — feature 001) are **reused**, not
redefined (the 010/011 precedent of reusing `AuditActorType`).

---

## §2 — `ConsentPolicy` (the logical, org-scoped, versioned notice)

```prisma
/// ConsentPolicy — an org-level, vertical/role-scoped, named consent notice,
/// identified by an opaque id + a stable `key`. The logical policy under which
/// immutable VERSIONS are published (FR-001/FR-003). Org-scoped: one org can never
/// list, read, edit, enforce, export, or audit another's policies (FR-001/Article VII).
model ConsentPolicy {
  id             String              @id @default(uuid()) // opaque identity (FR-003)
  organizationId String // tenant boundary (FR-001)

  /// The stable logical key a template's `config.consentNoticeKey` references and the
  /// join/required-step gate resolves by (FR-002/FR-003). Unique per org. Never the
  /// display name (which may change across versions).
  key String

  vertical     TemplateVertical // LEGAL | THERAPY | EDUCATION | FITNESS (FR-001)
  audienceRole OrgRole? // optional role/audience scope (e.g. PARTICIPANT); null = all (FR-001)
  name         String // display name (may carry org-authored text; never the identity)
  description  String? // optional admin description

  status ConsentPolicyStatus @default(ACTIVE) // ACTIVE | RETIRED (FR-005)

  // Attribution (FR-028) — the acting Owner/Admin (feature 001).
  createdByAccountId String

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  organization Organization           @relation(fields: [organizationId], references: [id])
  versions     ConsentPolicyVersion[]
  records      ConsentRecord[]

  // One logical policy per (org, key) — re-authoring/seed is idempotent (Article XII).
  @@unique([organizationId, key])
  @@index([organizationId, status]) // the org policy catalog (active first)
  @@index([organizationId, vertical, status]) // per-vertical resolution at the gate
}
```

**Notes.** `key` is the join point: a template declares `config.consentNoticeKey = "<key>"`
(011), and the gate resolves the org's `ConsentPolicy` with that `key`. `audienceRole`
lets a policy scope to e.g. PARTICIPANT/CLIENT vs. the host. No table mapping needed
(PascalCase like the rest of the schema).

---

## §3 — `ConsentPolicyVersion` (an immutable published version)

```prisma
/// ConsentPolicyVersion — a specific, IMMUTABLE published version of a ConsentPolicy
/// (FR-002): a localized body, a monotonic `version`, and an `effectiveFrom` time. The
/// CURRENTLY-EFFECTIVE version (greatest version whose effectiveFrom <= now) governs the
/// requirement (FR-003/C5). Retained forever for evidence; never edited in place. The
/// thing a ConsentRecord is version-pinned to (FR-012).
model ConsentPolicyVersion {
  id             String @id @default(uuid())
  organizationId String // denormalized for tenant scoping + the gate query
  policyId       String // the logical ConsentPolicy (FR-002)

  version       Int // monotonic per policy; strictly increasing (FR-003)
  effectiveFrom DateTime // when this version becomes the governing version (FR-003/C5)

  /// Localized notice content (FR-004/Article II). The i18n key is the niche-aware
  /// base body; `bodyByLocale` carries optional org-authored overrides per locale
  /// (e.g. { "en": "...", "hi": "..." }). At least one localization is required on
  /// publish (validated on write); the body is NEVER copied into audit payloads.
  bodyI18nKey               String
  bodyByLocale              Json? // { "<locale>": "<org-authored body>" } | null
  acknowledgmentLabelI18nKey String // the affirmative acknowledgment label (FR-026)

  // Attribution (FR-028) — the acting Owner/Admin who published this version.
  publishedByAccountId String

  createdAt DateTime @default(now())

  organization Organization    @relation(fields: [organizationId], references: [id])
  policy       ConsentPolicy   @relation(fields: [policyId], references: [id], onDelete: Cascade)
  records      ConsentRecord[]

  // One row per (policy, version) — publishing is idempotent on the version number
  // and monotonicity is enforced on write (Article XII / FR-003).
  @@unique([policyId, version])
  @@index([organizationId, policyId, effectiveFrom]) // currently-effective lookup (the gate)
  @@index([policyId, version]) // version-pinned record joins + auditor "which version"
}
```

**Immutability.** A published version's body/label/version/effectiveFrom are **never
edited in place** — a change is a **new version** (FR-002). This is enforced as a
**service invariant** (the admin update path only ever inserts a new version row) and
covered by a test (publish v2 → assert v1's row is byte-unchanged and still queryable).
The *acceptances* (`ConsentRecord`) carry the DB-level append-only trigger; a policy
version row is conceptually immutable but not trigger-guarded (it is never updated by
the app).

---

## §4 — `ConsentRecord` (the append-only acceptance log) — **DB-immutable**

```prisma
/// ConsentRecord — the IMMUTABLE record of a single consent DECISION (accept/decline/
/// withdraw) for one (subject, exact policy + version) (FR-006/FR-007). Append-only and
/// DB-immutable: the BEFORE-UPDATE/DELETE trigger feature 009 authored binds to this
/// table the moment it exists (FR-007/SC-005). A change of mind is a NEW record; the
/// LATEST decision for (subject, policyVersion) governs (FR-008/R10). Maps to the
/// lowercase physical table `consent_record` so the 009 trigger (unquoted identifier)
/// binds.
model ConsentRecord {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (FR-028)

  policyId        String // the logical ConsentPolicy (denormalized for evidence queries)
  policyVersionId String // the EXACT version this decision pins to (FR-006/FR-012)

  decision ConsentDecision // ACCEPT | DECLINE | WITHDRAW (FR-006)

  // --- The data principal / subject (FR-006) — a member OR an anonymous guest. ---
  subjectType      AuditActorType // ACCOUNT | GUEST
  subjectAccountId String? // set when subjectType = ACCOUNT
  subjectGuestId   String? // set when subjectType = GUEST (the 001 guest identity)
  /// A stable resolved key mirroring the lobby/media `resolvedIdentityKey`
  /// ('acct:<id>' | 'guest:<id>') so the join gate matches the subject deterministically.
  subjectKey       String

  // --- The acting party (FR-006/FR-027) — may DIFFER from the subject. ---
  // First-party: actor == subject. Admin-on-behalf / guardian (V1/V2): actor != subject.
  actorType      AuditActorType // ACCOUNT | GUEST | SYSTEM
  actorAccountId String?
  actorGuestId   String?
  /// The basis when the actor is not the subject (e.g. 'VERIFIED_DATA_PRINCIPAL_REQUEST',
  /// 'GUARDIAN'); null for a plain first-party decision (FR-027/C3). PII-free label.
  onBehalfBasis  String?
  /// The relationship of the acting party to the subject for guardian/third-party
  /// (e.g. 'GUARDIAN', 'PARENT'); null for first-party (FR-027/C3). Modeled now so the
  /// V1/V2 guardian flow lands without reshaping the record.
  relationship   String?

  /// The meeting/occurrence context the decision was captured in (the evidence-pack
  /// consent seam keys by meeting). Null for a policy-level decision captured outside a
  /// specific meeting (e.g. an admin-portal withdrawal). The 009 pack reads by meetingId.
  meetingId    String?
  occurrenceId String?

  correlationId String // Article XIII; flows from x-correlation-id (FR-006)
  createdAt     DateTime @default(now()) // the decision timestamp (FR-006)

  organization  Organization         @relation(fields: [organizationId], references: [id])
  policy        ConsentPolicy        @relation(fields: [policyId], references: [id])
  policyVersion ConsentPolicyVersion @relation(fields: [policyVersionId], references: [id])

  // The gate's hot path: the LATEST decision for (subject, version) (FR-008/R10).
  @@index([organizationId, subjectKey, policyVersionId, createdAt(sort: Desc)])
  // "Which version did this subject accept/decline/withdraw, when" (auditor, US3).
  @@index([organizationId, policyId, subjectKey, createdAt(sort: Desc)])
  // The evidence-pack consent seam for a session (009 reads by meeting, FR-023).
  @@index([organizationId, meetingId, createdAt])
  @@map("consent_record") // MUST match the 009 trigger's unquoted identifier (R4)
}
```

### Append-only enforcement (feature 009's already-authored trigger)

`prisma/migrations-extra/append_only.sql` already contains (lines 48–63), shipped by
009, a `to_regclass`-guarded block that — **once `consent_record` exists** — creates:

```sql
CREATE TRIGGER consent_record_no_update BEFORE UPDATE ON consent_record
  FOR EACH ROW EXECUTE FUNCTION audit_append_only();
CREATE TRIGGER consent_record_no_delete BEFORE DELETE ON consent_record
  FOR EACH ROW EXECUTE FUNCTION audit_append_only();
```

`audit_append_only()` `RAISE EXCEPTION` on any UPDATE/DELETE. **This feature does not
edit that SQL.** It (1) creates the table via the additive Prisma migration, then (2)
**re-applies the existing append-only block in the generated migration's tail** (the
009/010 precedent — paste the relevant block so `prisma migrate deploy` reproduces it in
every environment) so the guard binds deterministically in CI/prod, not only when the
extra file is run manually. A **tamper-attempt test** (direct `UPDATE`/`DELETE` on a row
→ refused) proves SC-005.

> **Migration ordering.** `ConsentPolicy`/`ConsentPolicyVersion`/`ConsentRecord` FK to
> `Organization` (001), and `ConsentRecord` references guest identities (001) +
> meetings/occurrences (002), so the migration prefix MUST sort **after** the latest
> existing `20260612050000_niche_templates` — name it `20260612060000_consent` (or
> later). Verify with a fresh-DB `prisma migrate deploy`.

---

## §5 — `Organization` back-relations (additive)

Add to `model Organization` (no field reshape — back-relations only, the 010/011
pattern):

```prisma
  // Feature 012 back-relations (additive) — consent, notices & acknowledgments.
  consentPolicies        ConsentPolicy[]
  consentPolicyVersions  ConsentPolicyVersion[]
  consentRecords         ConsentRecord[]
```

No back-relations are added to `Meeting`, `GuestIdentity`, or `Account`: `ConsentRecord`
references guest/meeting/occurrence by **id only** (no FK relation field) to avoid
touching those models and to keep the record robust against guest erasure (the
pseudonymous-ref convention — the subject id survives as evidence even after a
`guestIdentity.erasedAt`, mirroring how `AuditEvent.actorGuestId` is a bare ref).

---

## §6 — `TENANT_OWNED_MODELS` additions

Add to `packages/database/src/tenant.ts` so every admin/evidence query auto-scopes at
the data-access layer (Article VII):

```ts
  // Feature 012 — consent, notices & acknowledgments (Article VII). The admin policy
  // catalog/version surface + the consent-evidence read auto-scope through the
  // request-scoped tenant client; the join/recording/file/template gate evaluators use
  // the org-claim-scoped raw client (the 004/006/008/010/011 split).
  'ConsentPolicy',
  'ConsentPolicyVersion',
  'ConsentRecord',
```

---

## §7 — Audit event catalog (`CONSENT_ACTIONS`, via 009)

Add a `CONSENT_ACTIONS` block to `packages/shared/src/audit.ts` (mirroring
`TEMPLATE_ACTIONS`/`FILE_ACTIONS`) and a `ConsentAction` union member on
`AuditEventInput['action']`; widen the API recorder's `KNOWN_ACTIONS` allowlist
(`apps/api/src/audit/audit-recorder.service.ts`). Typed constructors live in
`apps/api/src/audit/consent-events.ts` (mirroring `template-events.ts`) — **facts/ids/
labels only**, never the notice body beyond its identity/version (FR-009/SC-010).

| Action | Target | Emitted when | Payload (facts only) |
|---|---|---|---|
| `consent.policy_published` | ConsentPolicy | A new logical policy is authored | `key`, `vertical`, `audienceRole?` |
| `consent.version_published` | ConsentPolicy | A new version becomes published (supersession) | `version`, `effectiveFrom`, `policyKey` |
| `consent.policy_retired` | ConsentPolicy | A policy is retired | `key` |
| `consent.accepted` | ConsentRecord | A subject (or actor-on-behalf) accepts | `policyId`, `version`, `subjectKey`, `meetingId?`, `onBehalfBasis?` |
| `consent.declined` | ConsentRecord | A subject declines (held in lobby) | `policyId`, `version`, `subjectKey`, `meetingId?` |
| `consent.withdrawn` | ConsentRecord | A subject (or Admin on a verified request) withdraws | `policyId`, `version`, `subjectKey`, `onBehalfBasis?` |
| `consent.join_denied` | Meeting | The join gate denies media issuance (default-deny) | `subjectKey`, `requiredPolicyIds`, `reason` |
| `consent.erasure_requested` | ConsentRecord/Account | A data-principal erasure request is recorded + routed | `subjectKey`, `routedTo: 'retention_erasure_seam'` |

The recording-start / template-step / file gates continue to emit **their own**
existing events through their owners (008 `recording.consent_decision` /
`recording.start_denied`; 011 `template.required_step_satisfied` /
`template.required_step_blocked`; 010 `file.access_denied`) — this feature supplies the
**verdict**, not new events on those surfaces, so the consuming features' audit shapes
are unchanged. `consent.*` are this feature's own events.

---

## §8 — Derived: the gate query (no new stored state)

The **required-consent determination** is *derived*, not stored (a key entity). For a
subject + meeting:

1. **Required policy set** = the `ConsentPolicy` rows for the meeting's org whose `key`
   appears in the meeting's required-consent declarations (the template's
   `config.consentNoticeKey` and/or the meeting's `requiredSteps` CONSENT step), filtered
   by `status = ACTIVE` and an `audienceRole` matching the subject's role (or null).
2. **Currently-effective version** per policy = the `ConsentPolicyVersion` with the
   greatest `version` whose `effectiveFrom <= now`. (None ⇒ that policy imposes no
   requirement yet — safe default.)
3. **Outstanding decision** per policy = the **latest** `ConsentRecord` for
   `(organizationId, subjectKey, that-version-id)` ordered by `createdAt desc`. `ACCEPT`
   ⇒ satisfied; `DECLINE`/`WITHDRAW`/none ⇒ **blocked**.
4. **Verdict** = `ALLOWED` iff **every** required policy is satisfied for the subject;
   else `BLOCKED` (join gate / recording / file / template). Ambiguity/unknown ⇒
   `BLOCKED` + logged (default-deny — FR-021).

This logic lives in a **single `ConsentEvaluator` service** (one source of truth) the
join gate and the three per-action gate adapters all call (R2/R10). It uses the **raw
`PrismaClient`** scoped by org (the 004/006/008/010/011 split) so the public/meeting-keyed
gates need no request-scoped tenant client and no cycle is introduced.

---

## §9 — Key Entities → models map (spec cross-reference)

| Spec Key Entity | This data model |
|---|---|
| **ConsentPolicy** | `ConsentPolicy` (§2) |
| **ConsentPolicyVersion** (immutable version) | `ConsentPolicyVersion` (§3) |
| **ConsentRecord** (append-only) | `ConsentRecord` (§4) — DB-immutable via 009's trigger |
| **Required-Consent Determination** (derived) | `ConsentEvaluator` query (§8) — not stored |
| **Consent Decision Event** (audit, via 009) | `CONSENT_ACTIONS` + `consent-events.ts` (§7) |
| **Evidence-Pack Consent Seam** (populated here) | `EvidencePackService.composeConsent` → `ConsentEvidenceDto[]` (contracts) |
| **Consent-Gate Verdict** (3 replaced seams) | the three real adapters (port-adapters contract) computing §8 |
| **Withdrawal / Erasure Request** | `ConsentRecord(WITHDRAW)` + `RETENTION_ERASURE_PORT` seam (R9) |
