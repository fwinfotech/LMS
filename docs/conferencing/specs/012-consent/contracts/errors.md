# Contract — Typed error codes (012)

Stable, machine-readable codes (Article XI): clients branch on `code`, never the message.
The shared envelope is `{ code, message, correlationId }`; web maps **403 = no DPDP
consent** and **409 = invalid state transition** to typed UI (the stack convention).

## New codes (added to `apps/api/src/common/error-codes.ts`)

| Code | HTTP | When | Surface / audit |
|---|---|---|---|
| `CONSENT_REQUIRED` | **403** | The join gate denies a media credential because a required policy's latest effective version is unaccepted (default-deny). | `mintToken` (004 seam) → records `consent.join_denied` |
| `CONSENT_POLICY_NOT_FOUND` | **404** | A referenced policy/version is unknown **or** belongs to another org (indistinguishable — tenant isolation). | admin + participant planes |
| `CONSENT_VERSION_CONFLICT` | **409** | Publishing a version whose number is not strictly greater than the current latest (monotonicity), an initial version != 1, or **accepting a non-effective/superseded version** (version-pinned accept). | admin publish; participant accept |
| `CONSENT_DECISION_NOT_APPLICABLE` | **409** | (Optional, per R10) a withdrawal with no outstanding acceptance, surfaced explicitly rather than silently coerced. MVP may instead record an idempotent no-op-effect and return the standing — the chosen behavior is asserted in tests. | participant/admin withdraw |

## Reused codes (already in the catalog — semantics unchanged)

| Code | HTTP | Role in 012 |
|---|---|---|
| `CONSENT_NOT_SATISFIED` | 403 | Recording-start refusal (008) — the **real** gate now genuinely returns it when consent is required-and-unaccepted. |
| `REQUIRED_STEP_NOT_SATISFIED` | 409 | A dependent action (recording-start) gated by an unsatisfied CONSENT required step (011). |
| `REQUIRED_STEP_BYPASS_DENIED` | 403 | A satisfy/bypass of a CONSENT step whose backing verdict is BLOCKED (011) — now driven by the real consent verdict. |
| `PERMISSION_DENIED` | 403 | Non-Admin authoring/versioning/retiring a policy or acting on-behalf; an Auditor attempting any consent mutation (read-only invariant). |
| `MFA_ENROLLMENT_REQUIRED` | 403 | An Owner/Admin without MFA invoking `consent:manage` (privileged). |
| `VALIDATION_FAILED` | 422 | A malformed policy/version body (missing localization, bad shape) — class-validator + the publish-time checks. |
| `INVALID_TOKEN` | 403 | A bad/expired session token on the participant plane. |
| `NOT_FOUND` | 404 | A foreign-org meeting/session on the participant plane (the 004/011 convention). |

## Default-deny & ambiguity

Where the required consent state is **ambiguous/unknown**, every gate (join / recording /
file / template) resolves to **BLOCKED + a recorded event** (`consent.join_denied` /
`recording.start_denied` / `file.access_denied` / `template.required_step_blocked`) — never a
silent allow (FR-021/Article I). The 403/409/404 split matches the established 001–011
semantics so the generated client + the existing `apiErrorCode` helper handle them without
new plumbing.
