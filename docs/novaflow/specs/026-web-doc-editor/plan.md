# Implementation Plan: Collaborative Yjs Doc Editor over REST

**Branch**: `026-web-doc-editor` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/026-web-doc-editor/spec.md`

## Summary

Close the build-report caveat "no rich-text/collaborative doc editor" by adding the first human editor
surface over NovaFlow's already-built CRDT op pipeline. A single web feature, no new package, no new
endpoint:

1. **`lib/doc-sync.ts` — the collaborative session (the engine, framework-agnostic).** `DocSession` wraps
   one browser-safe Yjs document over an injectable `DocTransport` (the `loadDoc`/`commitOp`/`listOps`
   slice of `NovaFlowClient`). `load()` decodes the server's base64 Yjs state into the local doc and seeds
   the seen-sequence cursor. `setText(next)` runs a minimal prefix/suffix diff into one Yjs op (at most one
   delete + one insert via `applyTextDiff`), captures it with `captureUpdate`, and — only if non-empty —
   commits it base64-encoded via `commitOp`, **without advancing the cursor**. `pull()` lists ops since the
   cursor, applies each to the local doc, advances the cursor to the max server sequence, and returns the
   merged text. Base64 uses `btoa`/`atob` (no Node `Buffer`).

2. **`components/doc-editor.tsx` — the React surface (thin presentation).** Opens a doc by id (calls
   `session.load()`), binds the body to a `<textarea>` whose `onChange` fans out to `session.setText(...)`,
   and runs a 1.5s `setInterval` poll that calls `session.pull()` and reflects merged text into the body
   **only when the textarea is not focused** (never clobber the active cursor). A failed open/commit renders
   an `ErrorBanner`; a failed poll is swallowed and retried.

3. **`components/app-shell.tsx` — wiring.** A new `/docs` nav entry and route mount the editor.

**Technical approach**: extend `apps/web` only; reuse `@novaflow/api-client` (the doc op methods + types)
and `@novaflow/crdt/browser` (feature 025's pg-free Yjs entry) UNCHANGED. The op endpoints already exist
and are exercised by the backend and time-travel views; this feature is the missing human driver. The named
safety invariant — **two sessions exchanging ops over REST converge to the same text** — ships as a new
invariant test that surfaced and fixed a real op-ordering bug (committing must not advance the cursor).

## Technical Context

**Language/Version**: TypeScript (strict) targeting the browser (web SPA), per the locked stack.

**Primary Dependencies**: `@novaflow/api-client` (`DocState`, `StoredOp`, `Transport`, and the
`NovaFlowClient` doc methods `loadDoc` / `commitOp` / `listOps` — reused unchanged); `@novaflow/crdt`
consumed via its browser subpath `@novaflow/crdt/browser` (`createDoc`, `applyUpdate`, `captureUpdate`,
`encodeState`, `text`, `Update` — the pg-free entry from feature 025; this feature adds `@novaflow/crdt` as
a `workspace:*` dependency of `apps/web`); React 19 + Vite + the app's `RuntimeProvider`/`useClient` context
and `ErrorBanner` (`status.tsx`) — all existing.

**Storage**: None added. The browser keeps an in-memory Yjs document per open session; durable persistence
is the server's existing `crdt_ops` append-only log, reached only through the existing REST op endpoints.
No migration, no schema change, no client storage.

**Testing**: Vitest projects — `unit` (the `DocEditor` component under jsdom: opens a doc and commits a
local edit as a base64 op, asserting the `POST /v1/docs/:docId/ops` request shape, via an in-memory
`Transport` fake and `runtimeWith`); `invariants` (the named CONVERGENCE invariant plus sequential-accumulation
and `applyTextDiff` insert/delete/replace/clear cases over an in-memory `DocTransport` server). No DB-backed
integration test — this surface is pure client over an injectable transport.

**Target Platform**: Modern-browser web SPA (Vite). Mobile (React Native) doc editing is out of scope for
this feature. Live WebSocket presence/awareness is out of scope (backend ws server not built).

**Project Type**: Web application — a React SPA feature (`apps/web`) over shared client/CRDT packages
(`packages/api-client`, `packages/crdt`).

**Performance Goals**: One minimal Yjs op per edit (prefix/suffix diff, never a whole-document resend); a
1.5s poll for near-realtime merge. No per-feature latency target beyond not blocking the editor on a poll
or a commit (both are async and non-blocking; a failed poll silently retries).

**Constraints**: Collaborative edits stay binary over the op endpoints — clients never hand-author ops
(Constitution IV). No Node `Buffer` in the browser bundle (`btoa`/`atob` only). No `pg`/`@novaflow/database`
reaching the bundle (browser-safe crdt entry). The UI never blank-screens on error (banner; Constitution
IX). A local commit must not advance the seen-sequence cursor (the convergence ordering guarantee).

**Scale/Scope**: Small surface — two new files (`doc-sync.ts`, `doc-editor.tsx`), a three-line edit to
`app-shell.tsx`, a one-line `package.json` dependency add. No new package, no endpoint, no migration.

## Constitution Check

*GATE: re-checked after design below. All touched principles PASS.*

- **IV. CRDT correctness** — PASS. Collaborative content rides Yjs ops behind the `@novaflow/crdt`
  adapter (via the browser entry), binary over the op endpoints; the client never hand-authors an op — each
  edit is diffed into a real Yjs update (`captureUpdate(applyTextDiff(...))`) and committed base64-encoded.
  Merges are deterministic and order-independent: Yjs guarantees convergence and `DocSession` only plumbs
  the binary updates through HTTP. The **named safety invariant** is **CONVERGENCE — two sessions editing
  the same doc and exchanging ops over REST converge to the same text**, proven by
  `apps/web/src/lib/doc-sync.invariant.test.ts`. That invariant caught a real ordering bug (committing
  advanced the cursor past an unpulled concurrent op); the fix is that only `pull()` advances the cursor and
  the local op is re-applied idempotently on the next pull.
- **IX. API & error discipline** — PASS. The session calls only the existing `/v1` doc endpoints through the
  api-client, which already unwraps `.data` and maps `{ error: { code } }` to typed errors. The editor never
  blank-screens: a failed open or commit is caught and rendered through the existing `ErrorBanner`
  (`apps/web/src/components/status.tsx`); a failed poll is swallowed and retried. No new error surface or
  envelope is introduced.
- **X. Clean / hexagonal architecture** — PASS. The collaborative logic lives in a framework-agnostic module
  (`apps/web/src/lib/doc-sync.ts`) over an injectable `DocTransport` port (the `loadDoc`/`commitOp`/`listOps`
  slice of `NovaFlowClient`); the React component is thin presentation that wires the session to a textarea
  and a poll. Tests inject an in-memory transport, never a real client. Strict TypeScript throughout; the
  browser-safe crdt entry keeps the node-only `pg` dependency out of the bundle (ports-before-runtimes,
  shared-core/thin-shell).

Not touched by this feature (no gate impact): I Graph integrity (no node/edge model change — this edits a
CRDT text field, not the graph), II Multi-tenancy (workspace scoping is enforced server-side by the existing
doc routes; this client adds no new data path), III Authorization (server is the authority on the existing
endpoints), V Temporal/append-only (the server's `crdt_ops` log is unchanged; this feature only reads/commits
through existing routes), VI Idempotency, VII Sandbox & egress, VIII Privacy & E2EE — this feature adds no
new write endpoint, no untrusted code, and no E2EE-sensitive path.

> **Named-invariant note**: this feature ships its OWN named safety-invariant test,
> `apps/web/src/lib/doc-sync.invariant.test.ts` (CONVERGENCE), run by the repo-wide Vitest `invariants`
> project as part of the hard gate. It does not rely solely on a sibling suite.

## Project Structure

### Documentation (this feature)

```text
specs/026-web-doc-editor/
├── spec.md              # Feature spec (as-built, backfilled)
├── plan.md              # This file (as-built)
└── tasks.md             # As-built task list
```

(No research.md / data-model.md / contracts/ needed: no open research question, no schema change, and the
doc op contracts already exist in `@novaflow/api-client` and the sync-server routes.)

### Source Code (repository root) — real monorepo paths (from the git diff)

```text
apps/web/
├── package.json                                    # EDIT: add "@novaflow/crdt": "workspace:*"
└── src/
    ├── components/
    │   ├── app-shell.tsx                           # EDIT: import DocEditor; add ['/docs','Docs'] nav
    │   │                                           #   entry + <Route path="/docs" element={<DocEditor/>}/>
    │   ├── doc-editor.tsx                           # NEW: DocEditor — open by id, textarea bound to
    │   │                                           #   session.setText, 1.5s poll → session.pull (no
    │   │                                           #   clobber while focused), ErrorBanner on failure
    │   └── doc-editor.unit.test.tsx                 # NEW (unit): opens a doc and commits a local edit as
    │                                               #   a base64 op via an in-memory Transport fake (jsdom)
    └── lib/
        ├── doc-sync.ts                             # NEW: DocSession + DocTransport port + applyTextDiff;
        │                                           #   load/setText/pull over @novaflow/crdt/browser;
        │                                           #   btoa/atob base64; commit does NOT advance throughSeq
        └── doc-sync.invariant.test.ts              # NEW (invariant): NAMED CONVERGENCE — two sessions
                                                    #   converge after concurrent edits; sequential
                                                    #   accumulation; applyTextDiff insert/delete/replace/clear

# Reused UNCHANGED (no edit):
packages/api-client/src/types.ts                    # DocState, StoredOp, Transport
packages/api-client/src/client.ts                   # NovaFlowClient.loadDoc / commitOp / listOps
packages/crdt/src/browser.ts                        # createDoc, applyUpdate, captureUpdate, encodeState,
                                                    #   text, Update (the pg-free browser entry, feat. 025)
apps/web/src/lib/runtime-context.tsx                # useClient (NovaFlowClient from RuntimeProvider)
apps/web/src/components/status.tsx                  # ErrorBanner
apps/web/src/theme.ts                               # button / input / theme tokens
apps/web/src/test-runtime.ts                        # runtimeWith (test-only fake runtime)
```

**Structure Decision**: Web-application layout over the existing monorepo. **No new package is created.**
The feature lives entirely in `apps/web`: one framework-agnostic engine module (`lib/doc-sync.ts`), one thin
React surface (`components/doc-editor.tsx`), and a small wiring edit to `app-shell.tsx`. The only manifest
change is adding `@novaflow/crdt` as a `workspace:*` dependency of `apps/web` so the browser entry is
importable. `@novaflow/api-client` and `@novaflow/crdt` are reused unchanged — the doc op endpoints, their
client wrappers, and the browser-safe Yjs entry already exist (features 007 and 025). This matches Principle
X (shared core, thin shells): the collaborative logic is in a testable module behind a port, the component is
presentation.

## Complexity Tracking

No constitutional deviations. This feature strictly consumes existing endpoints (the doc op routes), an
existing client (`@novaflow/api-client`), and an existing browser-safe CRDT entry (`@novaflow/crdt/browser`);
it introduces no new package, no migration, no new endpoint, and no new architectural pattern. The one
non-obvious decision — a local commit must NOT advance the seen-sequence cursor — is a correctness
requirement (not added complexity) that the convergence invariant enforces. Complexity Tracking is therefore
not applicable beyond that recorded note.
