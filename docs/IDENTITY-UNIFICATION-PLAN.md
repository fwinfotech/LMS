# Identity unification plan (workstream 087–094)

The sequenced plan to give the unified Lumen platform **one canonical identity** — so future LMS development
is never blocked by the VideoMeet/NovaFlow integration. Phase-0 artifact; the per-feature loop follows.

## Decisions (locked by the user, 2026-06-27)

1. **Unify identity, NOT storage.** A physical merge of the three account tables is blocked by hard
   constraints (see below). Instead: the LMS `Account` becomes the **sole credential authority**; the three
   account stores remain, joined by the **auditable `product_account_link`** table; we harden the bridge so
   the stores cannot drift and native auth is removed.
2. **Tenant-scoped identity.** One identity per `(tenant, email)` — matching the LMS `Account`'s existing
   `@@unique([tenantId, email])`. The product satellites become tenant-aware to match (VideoMeet
   Organizations and NovaFlow Workspaces map to an LMS tenant).

### Why not a physical merge (evidence from the 7-agent investigation)

- **Cross-schema FK unenforceable.** NovaFlow accounts live in the raw-pg `novaflow` schema (CRDT /
  append-only) — a locked decision (`INTEGRATION-ROADMAP.md:85-87`). Postgres/Prisma cannot enforce a
  `novaflow.* → public.accounts` FK, so a "shared-id" merge would be application-enforced only (audit-blind).
- **Tenancy mismatch.** `Account` is tenant-scoped; `VmAccount.email` is global-unique with no tenantId;
  Organizations / workspaces are their own tenant roots. Setting `product_account.id == account.id` collides.
- **Provisioning + erasure not coordinated.** SCIM/SSO/signup/invite create product accounts independently
  by email before any LMS link exists; LMS erasure touches only `public.accounts`. Both probes refuted the
  shared-id merge on these grounds. The additive bridge (071–086) is the correct foundation to harden.

## Target architecture

```
          LMS Account  (public.accounts)  ── sole credential authority, tenant-scoped (tenantId,email)
            │  the ONLY human auth: one JWT (JWT_ACCESS_SECRET), accountId + tenantId, role re-resolved per product
            │
   product_account_link  (public, Prisma) ── explicit, auditable, tenant-scoped 1:1 join (NO-HIJACK, EXACTLY-ONCE)
          ├──────────────► VmAccount        (public.vm_account)  — conferencing satellite; org role via Membership
          └──────────────► novaflow.accounts (novaflow schema, raw-pg) — workspace satellite; role via workspace_members
```

Invariants the workstream establishes: **no satellite without a same-tenant LMS link** · **role always from
the product membership, never the LMS token** · **erasing the LMS Account cascades to both satellites** ·
**one login surface (native human auth removed)**.

## Feature sequence (each: branch → build → full gate green → commit → merge --no-ff → memory)

| # | Feature | Type | Summary | Safety invariant |
|---|---------|------|---------|------------------|
| **087** | `auto-link-on-login` | additive | Wire the existing `autoLinkForCaller` (073) into LMS login success — a user logging into LMS auto-links any same-email, same-tenant product accounts. Non-blocking (a link failure never blocks login). | AUTO-LINK on login is idempotent + same-tenant only + never blocks auth |
| **088** | `org-workspace-tenant-binding` | additive schema | Add an LMS `tenantId` binding to VideoMeet `Organization` and a tenant binding for NovaFlow workspaces, so product accounts can be resolved/created tenant-scoped. Backfill existing rows to a default tenant. | every Organization/workspace resolves to exactly one LMS tenant |
| **089** | `lms-aware-provisioning-conferencing` | behavior | Conferencing signup/SCIM/SSO/invite-accept find-or-create the LMS Account (tenant-scoped) **first**, then create the VmAccount + write the link in one flow. | INV: no `VmAccount` is created without a same-tenant `product_account_link` |
| **090** | `lms-aware-provisioning-workspace` | behavior | NovaFlow register/SCIM/SSO/invite-accept find-or-create the LMS Account first, then create the novaflow account + link. | INV: no `novaflow.accounts` row without a same-tenant link |
| **091** | `account-parity-fields` | additive schema | Add to `Account` the fields LMS-as-sole-authenticator needs that only the products had: `emailVerifiedAt`, MFA state (`mfaState`/`mfaSecretEnc`/`mfaEnabledAt`), display-name source via `UserProfile`. Inert until the cutover. | parity columns classified in the schema-manifest guard |
| **092** | `cross-product-erasure-coordinator` | behavior | Register the conferencing + workspace erasers with the LMS consent/erasure executor so erasing the LMS Account cascades erasure to both satellites (no orphaned PII). | INV: after LMS Account erasure, neither satellite retains recoverable PII |
| **093** | `lms-only-auth-cutover` | cutover | Default both `AUTH_*_NATIVE_FALLBACK=0`; remove the native signup/login endpoints. The LMS token is the only human credential. Now safe (pre-release). | INV: a native credential resolves no principal; an LMS token + link does |
| **094** | `drop-redundant-auth` | cleanup | Remove now-dead native auth code (native session mint, password login UI hooks) once 093 is stable + frontends send the LMS token. | gate green; no dead-code references |

### Gating notes (honest)

- **093 (the cutover) depends on the frontends sending the LMS token** (the `D1` provider-bridge fold,
  `FRONTEND-FOLDIN-PLAN.md`). Pre-release means breaking the not-yet-folded product frontends is acceptable,
  but 093 should land *after* `D1` (or knowingly, accepting the product web/admin/mobile are dark until
  folded). Everything 087–092 is additive/green and keeps native auth working throughout.
- **088 backfill / tenant mapping** for VideoMeet Organizations and NovaFlow Workspaces is a genuine product
  mapping (which org belongs to which LMS tenant). Pre-release: default all to a single bootstrap tenant;
  revisit when real multi-tenant onboarding is designed. Flag at 088.
- Org/workspace **cannot** fold into Account — they are the per-product authz+config unit. `Membership` /
  `workspace_members` stay as the role carriers; role is re-resolved per request, never from the LMS token.

## Gate (unchanged)

`pnpm turbo run typecheck lint build` · `vitest run --project unit --project integration --no-file-parallelism`
· `pnpm test:invariants:gate`, on `lumen_unified_test` (both schemas). New tables → add to the harness
TRUNCATE list + classify in `schema-manifest-guard.test.ts`.
