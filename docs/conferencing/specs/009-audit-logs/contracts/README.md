# Contracts: Audit Logs & Compliance Evidence (feature 009)

OpenAPI 3.1 is the single source of truth (Article XI). These files specify the
**read / evidence** HTTP surface — NestJS controllers in the existing
`apps/api/src/audit/` module with `@nestjs/swagger` → `apps/api/openapi.json` →
`@repo/api-client`. Frontends consume `@repo/api-client` only (Article XIX).

**The write side is deliberately interface-only.** Audit events are written **only**
as a side effect of trust-relevant actions in their owning features, through the
unchanged `AuditPort` / `AuditRecorder` (Article XIV). There is **no**
`POST/PATCH/DELETE` under `/audit/**` in the contract — the absence of a write route
is what makes Auditor read-onlyness **structural** (FR-024; US2-AS3; the 001
precedent). This feature **hardens the store** behind that frozen interface (hash
chain + DB-enforced append-only + verification) without changing how features emit.

This surface is **internal/admin** (Owner / Admin / Auditor, and a support
redaction profile) — it lives only in `apps/admin`, never the participant
`apps/web`. All routes are `@OrgScoped` + `@RequirePermission('audit:read')` and read
through the request-scoped `TenantPrismaService` (another org is `NOT_FOUND` by
construction, Article VII).

## Files

| File | Surface |
|---|---|
| [audit-explorer.md](./audit-explorer.md) | Filterable event explorer (actor / session-room / action / time), single event, and **filtered export**. Generalizes the 001 identity-only list to the whole catalog. (US4) |
| [audit-timeline.md](./audit-timeline.md) | Per-session **chronological timeline** reconstruction. (US5) |
| [audit-verify.md](./audit-verify.md) | **Chain-verification** result for the org's chain (intact / broken-at-N). (US1) |
| [evidence-pack.md](./evidence-pack.md) | One-click **session evidence pack** (timeline + recording metadata + seams + verification). (US7) |
| [errors.md](./errors.md) | Typed error codes incl. 403 (default-deny / auditor write / non-permitted role) and 404 (tenant isolation) semantics. |

## Conventions (inherited from 001–008)

- **Error envelope** (global filter): `{ statusCode, code, message, correlationId, details }`.
  Clients branch on `code`, never `message` (Article XI).
- **Auth / scope**: `@OrgScoped` + `@RequirePermission('audit:read')`
  (Owner/Admin/Auditor — the existing permission). A non-permitted role (Host/
  Assistant/Participant) → `403 PERMISSION_DENIED` (recorded `access.denied`, the
  001/008 convention). The AUDITOR holds `audit:read` and **no** mutating permission
  (existing `MUTATING_PERMISSIONS` invariant) and there is no write route to call.
- **Tenant isolation**: every read is through `TenantPrismaService`; an event /
  session / chain in another org is `NOT_FOUND` (indistinguishable), Article VII.
- **Pagination**: cursor pagination (the existing `CursorPaginationQueryDto` —
  `limit` + `cursor`), newest-first for the explorer; the timeline is chronological
  (oldest-first) with a deterministic `(createdAt asc, sequence asc)` order.
- **Redaction (FR-022/FR-023, US6)**: every response is field-level redacted by the
  **viewer profile** (support / auditor / admin) at the serialization layer — a
  crafted request cannot retrieve a field the profile may not see; ambiguous content
  defaults to **hidden** (default-deny). Payloads never carry secrets/tokens/bodies/
  media regardless of role (the write-time scrub, FR-016).
- **Verification result travels with evidence**: the verify endpoint and the
  evidence pack both carry the chain-verification result; a detected break is a
  **200 result** with `intact: false` + the break point (not an HTTP error) so the
  integrity status is part of the evidence (FR-027; US1-AS6).
- **No new runtime dependency**: `sha256` is `node:crypto`; the advisory lock is
  plain SQL via Prisma.
- **i18n / a11y**: all viewer-facing strings are i18n keys (en + hi); the admin
  surfaces meet WCAG 2.2 AA (verification status not conveyed by color alone; the
  timeline is keyboard-navigable) — FR-033.
