# Phase 1 Data Model — UX Foundation (061)

This epic adds **no persisted server entity and no schema change**. The only persisted state is a
per-account preference node (an existing-shape graph node).

## account_preferences node (existing node type)
One node per `(account, workspace)`, resolved find-or-create by a natural key in its properties.

| property              | type                          | notes                                                 |
|-----------------------|-------------------------------|-------------------------------------------------------|
| `prefKey`             | string (`prefs:<accountId>`)  | natural key → deterministic find-or-create (idempotent)|
| `themeMode`           | `light` \| `dark` \| `system` | applied via `[data-theme]`                              |
| `locale`              | string (`en` \| `es` \| `pseudo`) | resolved + fallback by `@novaflow/i18n`            |
| `onboardingCompleted` | boolean                       | gates the first-run flow (shown once)                  |
| `version`             | number                        | preference schema version                              |

- Workspace-scoped + RBAC-governed like any node; edits are append-only-audited.
- Writes go through `client.updateNode` (PATCH) — LWW scalar attributes, replay-safe.

## Client artifacts (not persisted graph data)

### Design token set (`@novaflow/design-tokens`)
- Themed color tokens (bg/surface/border/text/accent/danger/success/warning/focusRing/overlay/…)
  + elevation; static tokens (space/radius/typography/z-index). `light`/`dark` value maps share the
  same themed-token name set (token-name parity invariant).

### Message catalog (`@novaflow/i18n`)
- `MESSAGE_KEYS` registry → `en` defines all keys (source of truth); `es` is partial (falls back to
  `en`); `pseudo` is generated from `en`. User-authored content is never translated (FR-024).

## Board/list/calendar node card (existing task/node)
- The draggable unit; a drop mutates existing attributes only: `status` (board column), `rank`
  (fractional order), `date` (calendar placement). No new entity — DROP-SINGLE-TARGET guarantees a
  drop resolves to exactly one `{ status, rank }`.
