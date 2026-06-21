# Requirements Checklist: Tele-Law Privilege & Evidence (030)

**Purpose**: Map every FR / SC in [spec.md](../spec.md) to its SHIPPED status + the safety-
invariant test that proves it. All requirements are **DONE** (merged to `main`). Cite the real
test file + the loudly-named invariant.

**Feature**: [spec.md](../spec.md) · [plan.md](../plan.md) · [data-model.md](../data-model.md) ·
[research.md](../research.md) · [contracts/](../contracts/)

## Content Quality

- [x] No implementation details leak into the spec (behavior + named seams only)
- [x] Focused on the tele-law privilege/evidence value (privilege marking, recording exclusion,
      sealed/in-camera disclosure gate)
- [x] All mandatory sections completed (Summary, User Scenarios, FRs, Key Entities, Out of
      Scope, Success Criteria)

## Requirement Completeness

- [x] No `[NEEDS CLARIFICATION]` markers remain
- [x] Requirements are testable and unambiguous
- [x] Success criteria are measurable
- [x] All acceptance scenarios are defined (US1–US4)
- [x] Scope is clearly bounded (3 flagged follow-ups, not dropped)

---

## Functional Requirements → shipped + proving test

| FR | Requirement (abridged) | Status | Where shipped | Proving test (loud invariant) |
| --- | --- | --- | --- | --- |
| **FR-001** | Host-only privilege marking on a live `MediaSession`; default-deny re-checked server-side; audited `privilege.mark_denied` on refusal | DONE | `PrivilegeService.markStart` + `requireHostOrDeny`; `@Public` `POST /session/:meetingId/privilege/mark/start` | [`us1-privilege-marking.spec.ts`](../../../apps/api/test/us1-privilege-marking.spec.ts) — *"a NON-host (guest) mark attempt → 403 PRIVILEGE_NOT_PERMITTED + audited (default-deny)"* (no interval created) |
| **FR-002** | One open privilege interval per session (guarded CAS); mark-stop closes it | DONE | transactional one-open check + `updateMany({ id, endedAt: null })` guarded close in `markStart`/`markStop` | [`us1-privilege-marking.spec.ts`](../../../apps/api/test/us1-privilege-marking.spec.ts) — *"a SECOND mark-start while one is OPEN → 409 PRIVILEGE_ALREADY_OPEN"* + *"mark-stop with no OPEN interval → 409 PRIVILEGE_NOT_OPEN"* |
| **FR-003** | The recording manifest excludes every privileged interval overlapping the captured span (fail-closed for an OPEN interval) | DONE | pure `deriveManifestSegments` in [`recording-manifest.service.ts`](../../../apps/api/src/privilege/recording-manifest.service.ts); `PrivilegeManifestDeriverImpl` returns OPEN as `null` | [`us2-privilege-manifest-exclusion.spec.ts`](../../../apps/api/test/us2-privilege-manifest-exclusion.spec.ts) — *"a privileged interval is provably ABSENT from the served manifest"* + *"FAIL-CLOSED: an OPEN interval … excludes from its start to the recording END"* |
| **FR-004** | The served media for a recording excludes privileged intervals (via the redaction port; mock in dev/tests) | DONE (control-plane; byte-cut mock) | `PRIVILEGE_REDACTION_PORT` + `MockPrivilegeRedactionAdapter`; `applyRedaction` records `REDACTION_APPLIED`/`REDACTION_FAILED` (never silent). Manifest exclusion holds regardless | [`us2-privilege-manifest-exclusion.spec.ts`](../../../apps/api/test/us2-privilege-manifest-exclusion.spec.ts) (manifest excludes the span); live byte-cut is flagged follow-up F1 |
| **FR-005** | Sealed-session access is default-deny + audited; only host/admin may read a sealed session's manifest | DONE | `SealedSessionService.requireSealedAccess`; `seal`/`unseal` host-only | [`us3-sealed-session-access.spec.ts`](../../../apps/api/test/us3-sealed-session-access.spec.ts) — *"a sealed session manifest read by a non-permitted (guest) caller → 403 + ACCESS_DENIED audited"*, *"the HOST may read … ; unseal restores guest access"*, *"an org ADMIN … may read"* |
| **FR-006** | Server-authoritative resolve: an OPEN interval on an ended session is closed + redacted | DONE | `PrivilegeService.resolveOpenIntervalsForSession`; gated `@Cron` [`privilege.sweeper.ts`](../../../apps/api/src/privilege/privilege.sweeper.ts) with direct `resolvePending()` | [`privilege-resolve-sweep.spec.ts`](../../../apps/api/test/privilege-resolve-sweep.spec.ts) — *"an OPEN interval on an ENDED session → closed RESOLVED_ON_END + audited"* + *"a second sweep is an idempotent no-op"* |
| **FR-007** | All privilege/seal custody is append-only and PII-free (timing, ids, labels-as-keys — never content/names) | DONE | append-only `PrivilegeIntervalEvent` + `SealedSessionAccessEvent` (DB triggers); typed [`privilege-events.ts`](../../../apps/api/src/audit/privilege-events.ts) exclude free text | [`privilege-append-only.spec.ts`](../../../apps/api/test/privilege-append-only.spec.ts) — *"any UPDATE/DELETE on privilege_interval_event is refused (append-only)"* + *"… on sealed_session_access_event …"*; PII-freeness continuously gated by [`audit-pii-free-generalized.spec.ts`](../../../apps/api/test/audit-pii-free-generalized.spec.ts) |
| **FR-008** | Tenant isolation: every row organizationId-scoped; cross-org reads → NOT_FOUND | DONE | RAW `PrismaClient` scoped by the verified token's `org` claim across all services | [`privilege-tenant-isolation.spec.ts`](../../../apps/api/test/privilege-tenant-isolation.spec.ts) — *"org B's host token cannot mark privilege on org A's meeting (404)"*, *"… cannot read org A's recording manifest (404)"*, *"… cannot seal org A's session (404)"*; plus the 041 cross-cutting `tenant-isolation-matrix.spec.ts` |

---

## Success Criteria → shipped + proving test

| SC | Criterion | Status | Proving test |
| --- | --- | --- | --- |
| **SC-001** | A privileged interval is provably absent from the manifest and served bytes (US2 invariant) | DONE | [`us2-privilege-manifest-exclusion.spec.ts`](../../../apps/api/test/us2-privilege-manifest-exclusion.spec.ts) — THE INVARIANT: *no segment overlaps `[pStart, pEnd)`*; the pure-deriver seam proof in [`privilege-owned-seam.spec.ts`](../../../apps/api/test/privilege-owned-seam.spec.ts) |
| **SC-002** | A non-host mark and a sealed-session read by a non-permitted caller are both 403 + audited | DONE | [`us1-privilege-marking.spec.ts`](../../../apps/api/test/us1-privilege-marking.spec.ts) (mark 403 + `privilege.mark_denied`) + [`us3-sealed-session-access.spec.ts`](../../../apps/api/test/us3-sealed-session-access.spec.ts) (sealed read 403 + `privilege.seal_access_denied`) |
| **SC-003** | Gate-green (typecheck/lint/test/build) with no `rbac.test.ts` churn (no new permission) | DONE | No `privilege:*` permission added; `PRIVILEGE_ACTIONS` spread into `AuditRecorder.KNOWN_ACTIONS`; full `pnpm gate` chain green at merge (see merge commit `030-privilege-and-evidence`) |

---

## Safety invariants (the loudly-named guarantees)

- **THE US2 INVARIANT** — a privileged span `[t0,t1]` is NEVER present in any served manifest
  segment; an OPEN span excludes fail-closed to the captured end; a span past the captured end
  is clamped (cannot widen the manifest). Enforced in the PURE `deriveManifestSegments`.
- **Non-weakening registry default** — with `PrivilegeModule`'s deriver absent, the registry
  default yields NO spans → the FULL captured span is served; the absence of the feature never
  relaxes a real exclusion ([`privilege-owned-seam.spec.ts`](../../../apps/api/test/privilege-owned-seam.spec.ts)).
- **Default-deny, recorded before the 403** — both the non-host mark refusal and the sealed-
  access refusal write their audit/custody record (awaited) BEFORE the 403 is observable.
- **Append-only custody** — the two `*Event` ledgers refuse any UPDATE/DELETE at the DB layer;
  the two MUTABLE rows keep only their single legitimate transition (interval `endedAt` set once;
  sealed `SEALED↔UNSEALED`).
- **Idempotent convergence** — one-open CAS, guarded close, idempotent seal upsert (P2002-safe),
  idempotent resolve sweep — all converge to one winner on double-submit / overlapping tick.

## Notes

- **FR-004 / live egress byte-cut** is the only partially-deferred item: the CONTROL-PLANE
  exclusion (manifest) is fully shipped and proven; the actual byte removal from the SFU egress
  output sits behind `PRIVILEGE_REDACTION_PORT` (deterministic mock today) as flagged follow-up
  **F1** — the served manifest excludes the span regardless, so US2/SC-001 hold today.
- Flagged follow-ups F2 (LEGAL template seed defaulting privilege/seal posture) and F3 (auto-
  lock the lobby on seal) are documented in [tasks.md](../tasks.md) — not dropped, orthogonal to
  the shipped host-driven marking.
