# Implementation Plan: Rich-Text Collaborative Editor & Document Time-Travel

**Branch**: `053-richtext-editor-timetravel` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/053-richtext-editor-timetravel/spec.md`

## Summary

Replace the plain `<textarea>` document surface (`apps/web/src/components/doc-editor.tsx`) with a true WYSIWYG
collaborative editor over the existing Yjs op plumbing, and turn document time-travel
(`apps/web/src/components/time-travel.tsx`) from a blind restore into a **preview-then-restore** experience that
renders the document's content as of any historical version before any write occurs.

Technical approach: model rich content as a Yjs `Y.XmlFragment` (ProseMirror-compatible rich-text type) bound to a
TipTap/ProseMirror editor in the web app via `y-prosemirror`. The binary Yjs updates ride the **unchanged** existing
op endpoints (`GET /v1/docs/:docId`, `GET/POST /v1/docs/:docId/ops`) — no new persistence model, no scalar
back-channel, clients never hand-craft ops. A framework-agnostic formatting model + HTML/text renderer lives in a new
`@novaflow/rich-text` package and is shared by the live editor, the historical **preview**, and the (P3) diff, so a
version reconstructed from `GET /v1/docs/:docId/at/:version` renders with identical structure to the live doc. Two
focused server changes are required and justified below: (1) tighten version-param validation so
`at/:version`/`restore` reject NaN / out-of-range / non-integer with a typed `VALIDATION_FAILED` (today they coerce via
`Number(...)` and would silently fall through); and (2) generalize the temporal restore from a `Y.Text`-only
re-creation to a structure-preserving restore that also reconstructs the rich `Y.XmlFragment` body. Everything else is
UI/rendering plus the shared rich-text package.

## Technical Context

**Language/Version**: TypeScript (strict) across all packages and apps; Node for the sync-server, browser/ESM for web.

**Primary Dependencies**: Fastify + `ws` sync-server (`apps/sync-server`); raw `pg` + hand-written SQL migration runner
(`packages/database`); Yjs behind `@novaflow/crdt` (`createDoc`, `applyUpdate`, `encodeState`, `captureUpdate`,
`text`/`list`/`map`, and a new `xml` accessor for `Y.XmlFragment`); `@novaflow/temporal` (`TemporalService`:
`asOfVersion`, `restoreText` → generalized to `restoreDoc`); `@novaflow/api-client` (`loadDoc`, `commitOp`, `listOps`,
`history`, `docAt`, `restore`); React 19 + Vite + TanStack Query + Zustand (`apps/web`). New web editor deps: TipTap
v2 (ProseMirror) + `y-prosemirror` + a strict HTML sanitizer (e.g. DOMPurify) for paste coercion. New shared package
`@novaflow/rich-text` is framework-agnostic (no React import) like `@novaflow/view-blocks`.

**Storage**: PostgreSQL via existing tables only — `crdt_ops` (append-only, bytea updates), `crdt_snapshots`,
`nodes` (the `doc` node), `audit_log`. **No new tables, no migration.** Rich content lives entirely inside the Yjs
document already persisted as ops; the historical-content endpoint already returns enough state to reconstruct it.

**Testing**: Vitest projects `unit` / `integration` / `invariants`. Invariant tests assert preview-is-read-only
(zero new ops), rich-text convergence (order-independent, byte-identical `Y.XmlFragment` state), restore
non-destructiveness for rich docs (existing temporal invariant extended), and cross-workspace unreachability.
DB-backed tests skip cleanly when `TEST_DATABASE_URL` is unset.

**Target Platform**: Web SPA (Vite, modern browsers) is the primary and only v1 target for the editor and time-travel
UI. Server runs on Node. Mobile (`apps/mobile`) has no document surface today and is explicitly out of scope for v1
(spec Assumptions); the shared `@novaflow/rich-text` renderer keeps a later mobile epic cheap.

**Project Type**: Web application (React SPA) + Fastify API service in a pnpm/Turborepo monorepo, with logic pushed
into framework-agnostic shared packages (hexagonal).

**Performance Goals**: A selected historical version previews within 1 s for a typical multi-page document under
normal local conditions (SC-007). Typing latency in the editor stays interactive; remote-op poll continues at the
existing ~1.5 s cadence and merges without clobbering in-progress edits.

**Constraints**: Strict TS, boundary validation, `{ data, meta }` envelope + machine-readable error codes, never a 500
on bad input, UI never blank-screens (banner/boundary). Collaboration stays poll-based over HTTP op endpoints (backend
`ws` remains deferred); no live cursors/presence in v1. Editor must degrade gracefully on very large documents
(virtualized/streamed rendering) rather than freezing the tab.

**Scale/Scope**: Single new shared package, one generalized temporal method + one accessor in `@novaflow/crdt`, two
hardened route handlers, one rewritten web editor component, one rewritten web time-travel component, and a small
preview/diff renderer. No change to the public op/ history/ at/ restore endpoint shapes (only stricter validation on
the version param).

## Constitution Check

*GATE: must pass before Phase 0 research; re-checked after Phase 1 design.*

- **I. Graph integrity & invariants — PASS.** The `doc` node stays a single graph node; its rich body remains
  collaborative content inside one Yjs document, never duplicated. Named invariant tests are required (below): rich
  convergence, preview-read-only, restore non-destructiveness. No new edges; existing edges untouched (spec Key
  Entities).
- **II. Workspace isolation (NON-NEGOTIABLE) — PASS.** Every load/op/history/preview/diff/restore path already runs
  through `requirePrincipal` and is scoped by `workspace_id` in `crdt_ops`/`TemporalService`. This feature adds no new
  table and no new query path that could bypass scoping; an invariant test asserts a workspace-B caller cannot
  preview/history/diff/restore a workspace-A `docId` (FR-021, SC-009).
- **III. Authorization — node/edge RBAC (NON-NEGOTIABLE) — PASS (reuse).** Restore stays gated by
  `policy.assertCan('node:update')` on the server (sole authority); preview/history/diff require only a read-capable
  principal. The client merely hides/disables the Restore button for read-only roles — UI affordance only (FR-019,
  FR-022). This feature does not add per-node ownership; restore authorization rides the existing coarse
  `node:update` gate and automatically tightens when real auth/ownership land. No new privileged action is introduced.
- **IV. CRDT correctness — PASS.** Rich content is a Yjs `Y.XmlFragment`; merges are Yjs-deterministic and
  order-independent. Edits stay **binary over the op endpoints** via `y-prosemirror` → `captureUpdate` → `commitOp`;
  the editor never invents ops by hand (FR-005, FR-012). Convergence is proven by an extended invariant test over rich
  state. No scalar conflict is introduced (rich body is sequence CRDT, not an LWW register), so no new Conflict Card.
- **V. Temporal & append-only (NON-NEGOTIABLE) — PASS.** Preview is strictly read-only (FR-015, SC-005): it only
  calls `GET .../at/:version`, appends nothing. Restore remains a **new op**, never a destructive overwrite; history is
  never rewritten (FR-018, SC-006). The generalized `restoreDoc` still appends one update reconstructing the prior
  state and is itself reversible — the existing time-travel invariant is extended to cover the rich body, not relaxed.
- **VI. Idempotency & exactly-once — PASS (reuse).** Offline/queued rich edits replay through the existing
  `@novaflow/api-client` op path (`sync-engine`/`offline-queue`) to exactly one effect each on reconnect (FR-011);
  Yjs makes re-applied updates idempotent. No new unsafe write surface is added (restore is an authenticated op, not a
  public/connector write), so no new `Idempotency-Key` contract is required beyond the existing op mechanism.
- **VII. Sandbox & egress safety — PASS (scoped).** No untrusted/third-party code runs. The one egress-adjacent
  risk is **pasted external HTML**: paste is sanitized and coerced to the supported block/inline set with a strict
  allow-list (no `<script>`, no remote-loading `src`/`href` schemes beyond http(s)/mailto), so no script execution or
  remote-content injection is persisted (FR-007, edge: unsupported pasted content). Sanitization is unit-tested.
- **IX. API & error discipline — PASS (with a fix).** All endpoints keep the `{ data, meta }` envelope and
  machine-readable codes; the editor and time-travel views render an `ErrorBanner`/boundary, never blank-screen
  (FR-023). **Fix required**: `GET /v1/docs/:docId/at/:version` and `POST .../restore` today coerce the version with
  `Number(...)` and would silently proceed on `NaN`/out-of-range; this plan validates the version param and throws a
  typed `ValidationFailedError` (422, `VALIDATION_FAILED`) so invalid versions never 500 and never silently fall back
  to the current version (FR-020, SC-008).
- **X. Clean / hexagonal architecture — PASS.** The formatting model, sanitizer, and renderer live in the
  framework-agnostic `@novaflow/rich-text` package (no React dependency, mirroring `@novaflow/view-blocks`), reused by
  the live editor, the preview, and the diff. React components stay thin presentation. Domain (`temporal`, `crdt`)
  keeps no infrastructure dependency; the new `xml` accessor and `restoreDoc` are pure domain extensions. Strict TS +
  boundary validation throughout.

No deviations require Complexity Tracking.

## Project Structure

### Documentation (this feature)

```text
specs/053-richtext-editor-timetravel/
├── plan.md              # This file
├── research.md          # Phase 0 output (rich-text Yjs binding choice; sanitizer; restore-of-XmlFragment)
├── data-model.md        # Phase 1 output (rich-text doc shape: Y.XmlFragment schema, supported marks/nodes)
├── quickstart.md        # Phase 1 output (run editor + preview locally; drive two sessions to converge)
├── contracts/           # Phase 1 output (at/:version validation contract; renderer/editor port interfaces)
└── tasks.md             # Phase 2 output (/speckit-tasks — NOT created here)
```

### Source Code (repository root)

```text
packages/
├── rich-text/                                  # NEW — framework-agnostic formatting model + renderer + sanitizer
│   ├── package.json                            # @novaflow/rich-text (no React dep; mirrors view-blocks)
│   ├── tsconfig.json
│   ├── tsup.config.ts
│   └── src/
│       ├── index.ts
│       ├── schema.ts                           # supported block/inline set (h1-3, p, ul, ol, code-block; bold,
│       │                                       #   italic, inline-code, link) — the ProseMirror/Yjs schema
│       ├── render-html.ts                      # doc-state -> sanitized HTML (shared by preview + diff)
│       ├── render-text.ts                      # doc-state -> plain text (mobile/diff fallback)
│       ├── sanitize.ts                         # paste/import coercion to the supported set (allow-list)
│       ├── diff.ts                             # rich added/removed diff between two doc states (P3, FR-017)
│       ├── schema.unit.test.ts
│       ├── sanitize.unit.test.ts               # no <script>, no remote src; coercion of unsupported paste
│       ├── render.unit.test.ts                 # round-trip structure; no raw-markup leakage
│       └── roundtrip.invariant.test.ts         # persist->reconstruct->render is structure-identical (FR-006)
│
├── crdt/src/
│   └── yjs-adapter.ts                           # EXTEND — add `xml(doc, name)` accessor for Y.XmlFragment
│                                                #   (export via index.ts + browser.ts)
│
└── temporal/src/
    ├── temporal-service.ts                      # EXTEND — generalize restoreText -> restoreDoc that reconstructs
    │                                            #   the full prior state (incl. Y.XmlFragment body), still one
    │                                            #   appended op, non-destructive; keep text path for plain docs
    └── temporal-service.invariant.test.ts       # EXTEND/ADD — restore-of-rich-doc preserves & reverses history

apps/sync-server/src/
└── routes.ts                                    # EDIT — validate version param on GET .../at/:version and
                                                 #   POST .../restore: reject NaN/non-integer/out-of-range with
                                                 #   ValidationFailedError (typed, 422); shapes unchanged
apps/sync-server/test/
└── docs-version-validation.integration.test.ts  # NEW — invalid version => typed VALIDATION_FAILED, never 500;
                                                 #   cross-workspace at/history/restore => unreachable (FR-021)

apps/web/src/
├── lib/
│   ├── doc-sync.ts                              # EXTEND — rich session over Y.XmlFragment (load/commit/pull of
│   │                                            #   binary updates); keep plain-text path for back-compat
│   └── doc-sync.invariant.test.ts              # EXTEND — rich convergence + remote-op-merge-without-clobber
│
└── components/
    ├── doc-editor.tsx                           # REWRITE — TipTap/ProseMirror WYSIWYG bound via y-prosemirror to
    │                                            #   the rich DocSession; toolbar + shortcuts (FR-001..FR-004,8)
    ├── doc-editor.unit.test.tsx                # EXTEND — apply each format; empty-doc canvas; paste sanitized
    ├── rich-view.tsx                            # NEW — thin React wrapper around @novaflow/rich-text render-html
    │                                            #   (used by preview + diff); renders sanitized HTML safely
    ├── time-travel.tsx                          # REWRITE — version list + read-only PREVIEW pane (docAt) +
    │                                            #   (P3) diff vs current; Restore gated/hidden for read-only role
    └── time-travel.unit.test.tsx               # NEW — select version => preview renders; preview emits zero ops;
                                                 #   restore disabled for read-only; invalid version => banner
```

**Structure Decision**: Web application + API service in the existing monorepo. The only **new package** is
`@novaflow/rich-text` (framework-agnostic, the single shared rendering path mandated by Principle X and the spec's
"shared renderer in shared package" assumption). Everything else **extends existing code**: `@novaflow/crdt` gains one
`xml` accessor; `@novaflow/temporal` generalizes restore to cover the rich body; `apps/sync-server/src/routes.ts`
hardens version validation; `apps/web` rewrites the two stub components and extends `doc-sync`. No new tables, no
migration, no new endpoints — the existing CRDT/temporal op surface is reused exactly as the spec assumes.

## Complexity Tracking

> No constitution violations — section intentionally empty. The one new package (`@novaflow/rich-text`) is required by
> Principle X (shared, framework-agnostic logic reused by editor + preview + diff) and is not a deviation; the two
> server edits (version validation, generalized restore) bring existing handlers into compliance with Principles IX and
> V rather than departing from them.
