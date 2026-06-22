# Phase 1 Data Model: Audit Ledger Wiring, Activity Feed & Trust Page

## Audit entry (read model over `audit_log`)

| field | type | notes |
|-------|------|-------|
| `seq` | number | monotonic bigserial — the chain order + the pagination cursor |
| `id` | string (uuid) | row id |
| `workspaceId` | string (uuid) | tenant scope (Art. II) — every read filters on it |
| `actorId` | string \| null | the **server-resolved** principal (FR-004), never client-supplied |
| `action` | string | `node.created`/`node.updated`/`node.deleted`/`edge.created`/`doc.op.committed`/`doc.restored`/`member.role.changed` |
| `target` | string \| null | affected node/edge/doc id |
| `payload` | object | bounded change summary (FR-021) — never unbounded content |
| `prevHash` | string \| null | previous entry's `hash` (null = genesis) |
| `hash` | string | sha256 over `(prevHash, ws, actor, action, target, payload, created)` |
| `created` | string (ISO) | server timestamp |

Reused verbatim from `@novaflow/audit` `AuditRecord`. No schema change. Optional composite index
`audit_log (workspace_id, action, actor_id, seq)` keeps filtered reads off a scan.

## Audit page (`GET /v1/audit` response)

`{ data: AuditEntry[], meta: { nextCursor: string | null } }` — entries in seq order, page-capped.

## Chain head (`GET /v1/audit/head`)

`{ data: { headHash: string | null, count: number }, meta: {} }` — derived projection, not stored.
`headHash` = latest entry's `hash` (null for an empty chain); `count` = entry total. Re-derivable by an
external party from an exported entry list (FR-020).

## Verify result (`GET /v1/audit/verify`)

`{ data: { ok: boolean, brokenAt?: number, verifiedThrough?: number }, meta: {} }`. `ok:true` on an
intact chain; `ok:false, brokenAt:N` for the first broken seq; `verifiedThrough` reports the last seq
checked when a cap bounds a very large chain.

## Activity item (`GET /v1/activity`, computed — never stored)

| field | type | notes |
|-------|------|-------|
| `id` | string | stable key (`audit:<seq>` or `op:<docId>:<serverSeq>`) |
| `kind` | `'audit' \| 'doc'` | source |
| `actorId` | string \| null | resolved actor (placeholder rendered when removed/pseudonymized) |
| `action` | string | machine action name |
| `target` | string \| null | affected entity |
| `description` | string | plain-language string for the feed |
| `created` | string (ISO) | timestamp — reverse-chronological sort key |
| `seq` | number | tiebreak / cursor |
| `deepLink` | `{ docId, version } \| null` | present for document items → `/history?doc=&version=` |
