# Contract — Error Codes & HTTP Semantics (011)

All errors use the existing typed `AppException` envelope; clients branch on the
machine-readable `code`, never the message (the 001 convention,
`apps/api/src/common/error-codes.ts`). New codes added by this feature are below;
existing codes (`PERMISSION_DENIED`, `VALIDATION_FAILED`) are reused. Messages are
localized (i18n) — the `code` is stable.

## New error codes

| Code | HTTP | When | Article / FR |
|---|---|---|---|
| `TEMPLATE_CONFIG_INVALID` | **422** | a template create/clone/edit carries a malformed `config` — unknown admission policy / layout / required-step type, out-of-range reminder offset, a **contradictory posture**, or a raw literal where an i18n key is required. The reason is **field-specific + localized** so the editor can surface it. | FR-002 / SC-009 / Article XVII |
| `TEMPLATE_NOT_FOUND` | **404** | a `templateId` on select/read/clone/edit/archive is unknown, belongs to **another org** (indistinguishable from nonexistent — the 001 convention), or is **ARCHIVED** when a selectable template is required. | FR-007 / FR-025 / SC-013 / Article VII |
| `REQUIRED_STEP_NOT_SATISFIED` | **409** | a gated action is attempted while its required step is **PENDING** (e.g. start recording before consent; pass the gated lifecycle point before intake). An **invalid state transition** (Article XII), not a malformed request. | FR-015 / SC-003 |
| `REQUIRED_STEP_BYPASS_DENIED` | **403** | an attempt to **skip / force-satisfy** a required step without the backing verdict (the seam returns BLOCKED) — a forced skip is refused. | FR-016 / SC-003 |

## Reused codes

| Code | HTTP | When |
|---|---|---|
| `PERMISSION_DENIED` | **403** | a non-Admin attempts `template:manage` (create/clone/edit/archive); a token not authorized for a required-step satisfy action (default-deny). Emits the standard `access.denied` audit (the 001/002 convention — there is no `template.*_denied` for authorization). |
| `VALIDATION_FAILED` | **400/409** | the request envelope fails the global `ValidationPipe` (whitelist+forbidNonWhitelisted), or a `(org, vertical, name)` uniqueness conflict on create. |

## HTTP-semantics rationale

- **403 vs 409 vs 422** (the spec's "incl. 403/409 semantics"):
  - **422 `TEMPLATE_CONFIG_INVALID`** — the *content* of the template config is
    malformed (a distinct code so the editor surfaces a localized, field-specific
    reason; SC-009). Kept separate from the 400 envelope `VALIDATION_FAILED`.
  - **409 `REQUIRED_STEP_NOT_SATISFIED`** — a **valid request** that is an
    **invalid state transition** (the session cannot proceed past a gate whose step
    is unsatisfied) — Article XII (409 semantics for invalid transitions, never
    silently coerced).
  - **403 `REQUIRED_STEP_BYPASS_DENIED` / `PERMISSION_DENIED`** — an
    **authorization / no-bypass** refusal (a forced skip or a non-Admin manage),
    default-deny + recorded.
  - **404 `TEMPLATE_NOT_FOUND`** — not-found / cross-tenant / archived (cross-tenant
    is **indistinguishable** from nonexistent — Article VII / the 001 convention).

## Audit linkage on errors

- A **blocked gated action / forced skip** → `template.required_step_blocked`
  (hash-chained via the unchanged 009 recorder) in addition to the `409`/`403`.
- An **authorization** refusal → the standard `access.denied` (existing catalog).
- A malformed config (`422`) is a **write rejection** — nothing is stored, so there
  is no template-lifecycle audit event for it (the rejection is the outcome).
