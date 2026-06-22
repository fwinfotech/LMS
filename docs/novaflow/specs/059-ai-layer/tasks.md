# Tasks: AI Layer — NL→NovaQL, Copilot & Grounded Narratives

**Input**: Design documents from `/specs/059-ai-layer/`

**Prerequisites**: plan.md (required), spec.md (required for user stories)

**Tests**: REQUIRED by this project's constitution (Art. I "every feature proves at least one safety property
with a named invariant test"; §Quality Gates "invariant-first"). Every story below ships unit/integration tests
plus the epic's named safety invariants.

**Organization**: Tasks are grouped by user story to enable independent implementation and testing of each story.

## Named safety invariants this epic proves

The trust spine of this epic — "the model only proposes or narrates; the deterministic engines stay the source
of truth" (FR-034/FR-035). Each invariant below has a named test task and maps to success criteria:

- **INV-AI-1 — Oracle-gated query**: every NL→NovaQL compilation either parses against the existing parser and
  executes, or returns a 4xx `PARSE_ERROR` — never a 500, never an executed unparsed query (SC-001, SC-002).
  Test: `packages/ai/src/nl-query/compiler.invariant.test.ts`.
- **INV-AI-2 — Citation-set closure (no hallucinated citations / no fabricated activity)**: every citation a
  model emits belongs to the closed verified-input/result set; any out-of-set citation and its claim are dropped
  before delivery; empty windows yield zero fabricated claims (SC-003). Test:
  `packages/ai/src/narrative/narrative-citations.invariant.test.ts`.
- **INV-AI-3 — Cycle-safe suggestions / no side-effect writes**: every returned `depends_on` suggestion passes
  the Tarjan cycle pre-check, and suggesting never creates an edge (SC-004). Test:
  `packages/ai/src/suggest/dependency-suggester.invariant.test.ts`.
- **INV-AI-4 — Workspace isolation across all AI output**: zero cross-workspace nodes/ids in any answer,
  citation, or suggestion (SC-005, Art. II). Test:
  `apps/sync-server/src/ai-tenant-scope.invariant.test.ts`.
- **INV-AI-5 — Permission containment**: AI never returns a node the caller could not have queried directly
  (SC-005, Art. III). Test: `apps/sync-server/src/ai-authz.invariant.test.ts`.
- **INV-AI-6 — Deterministic-path-only persistence**: conflict resolutions and workflow registrations reach
  persistence only via the CRDT op path / sandbox, never by a direct AI write; each state-changing accept emits
  exactly one attributed audit entry (SC-006, Art. IV/VII). Test:
  `apps/sync-server/src/ai-write-path.invariant.test.ts`.
- **INV-AI-7 — Engine-validated schedule claims**: every quantitative slip-radar claim matches a fresh engine
  run within tolerance; unvalidatable claims are dropped (SC-007). Test:
  `packages/ai/src/narrative/slip-radar.invariant.test.ts`.
- **INV-AI-8 — Durable rate limiting**: per-principal limits are enforced from a durable store and survive an
  instance restart (SC-009). Test: `apps/sync-server/src/ai-rate-limit.invariant.test.ts`.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story the task serves (US1–US7), or `INFRA`/`POLISH` for shared/cross-cutting work
- All paths are exact NovaFlow repository paths

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Stand up the new `@novaflow/ai` package and its build wiring so all stories can build against it.

- [ ] T001 [INFRA] Create the new package skeleton `packages/ai/package.json` (name `@novaflow/ai`; deps on
  `@novaflow/novaql`, `graph-core`, `temporal`, `audit`, `forecasting`, `conflicts`, `crdt`, `workflow-engine`,
  `permissions`, `shared-kernel`; devDep `@anthropic-ai/sdk`), plus `packages/ai/tsconfig.json` and
  `packages/ai/tsup.config.ts` mirroring an existing domain package (e.g. `packages/forecasting`).
- [ ] T002 [INFRA] Create the barrel export `packages/ai/src/index.ts` (empty re-export stub the stories fill in)
  and register `@novaflow/ai` in the root `pnpm-workspace.yaml` / `turbo.json` if not auto-discovered.
- [ ] T003 [P] [INFRA] Add `@novaflow/ai` to Vitest projects (`unit`/`integration`/`invariants`) in the root
  `vitest.config.ts` (or `vitest.workspace.ts`) so `packages/ai/src/**.*.test.ts` are picked up.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The model port, tier config, the citation-set oracle, durable usage store + rate limiter, error
codes, and the AI router shell — everything every user story depends on.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T004 [INFRA] Define `ModelPort` (`complete` + constrained `toolUse`) in
  `packages/ai/src/ports/model-port.ts` — the domain depends on this interface only (Art. X).
- [ ] T005 [P] [INFRA] Implement the model-tier config in `packages/ai/src/tiers/model-tier.ts` mapping task
  tiers → Claude model ids (`claude-opus-4-8` / `claude-sonnet-4-6` / `claude-haiku-4-5`), config-driven and
  swappable without touching call sites (FR-033).
- [ ] T006 [P] [INFRA] Unit-test the tier selector in `packages/ai/src/tiers/model-tier.unit.test.ts`
  (default = sonnet; escalation/override via config, no call-site change).
- [ ] T007 [INFRA] Implement the Anthropic adapter in `packages/ai/src/adapters/anthropic-model-adapter.ts` —
  the ONLY place `@anthropic-ai/sdk` is imported; honors the time budget and surfaces failures as a typed
  `AI_UNAVAILABLE` rather than throwing raw (FR-032, edge: model timeout). Depends on T004.
- [ ] T008 [INFRA] Implement the closed evidence set + `validateCitation` in
  `packages/ai/src/grounding/citation-set.ts` — rejects any model-emitted id not in the closed set (FR-035).
- [ ] T009 [P] [INFRA] Unit-test the citation set in `packages/ai/src/grounding/citation-set.unit.test.ts`
  (in-set passes; out-of-set rejected; deleted/shredded target degrades to "unavailable"). Depends on T008.
- [ ] T010 [INFRA] Define the durable usage/quota `UsagePort` in `packages/ai/src/usage/usage-port.ts`
  (per-principal/per-workspace counter + cost metering interface) (FR-036).
- [ ] T011 [INFRA] Append the `ai_usage` migration (durable per-principal/per-workspace rate-limit + cost/metering
  counter, carries `workspace_id`) to `packages/database/src/migrations.ts` (FR-036). Depends on T010.
- [ ] T012 [INFRA] Implement the Pg-backed `UsagePort` adapter in `apps/sync-server/src/pg-usage-store.ts`
  (durable counter, survives restart). Depends on T010, T011.
- [ ] T013 [INFRA] Implement the per-principal durable rate limiter in `apps/sync-server/src/ai-rate-limit.ts`
  over `ai_usage` (enforced server-side BEFORE the model call, returns `RATE_LIMITED`) (FR-036). Depends on T012.
- [ ] T014 [INFRA] Register AI error codes (`AI_UNAVAILABLE`, `AI_INVALID_OUTPUT`, `INSUFFICIENT_GROUNDING`,
  `RATE_LIMITED`; `PARSE_ERROR` already exists) in `apps/sync-server/src/errors.ts` so they map to 4xx in the
  `{ data, meta }` envelope, never 500 (FR-037, Art. IX).
- [ ] T015 [INFRA] Create the AI router shell `apps/sync-server/src/ai-routes.ts` (registers route stubs, wires
  `requirePrincipal` for server-side authz, the rate limiter from T013, and structured request-id logging) and
  mount it from `apps/sync-server/src/routes.ts`. Depends on T013, T014.
- [ ] T016 [P] [INFRA] Add the structured-log + metrics wrapper (latency, token/cost, model tier, success/failure,
  citation-drop counts) for every AI invocation in `packages/ai/src/observability/ai-metrics.ts` (FR-039).
- [ ] T017 [P] [INFRA] Extend the API client transport + error mapping for AI endpoints in
  `packages/api-client/src/types.ts` (AI request/response + error-code types) and add the error-code mapping test
  `packages/api-client/src/ai.unit.test.ts` (`{error:{code}}` → typed errors) (Art. IX).
- [ ] T018 [INFRA] **[INV-AI-8]** Durable-rate-limit invariant test in
  `apps/sync-server/src/ai-rate-limit.invariant.test.ts` — over-limit floods get `RATE_LIMITED`; counter survives
  a simulated instance restart (DB skips cleanly when `TEST_DATABASE_URL` unset). Depends on T013.

**Checkpoint**: Foundation ready — model port, tier config, citation oracle, durable rate limiter, error codes,
AI router shell, and client wiring all exist. User stories can now proceed.

---

## Phase 3: User Story 1 — Ask in plain English, get a verified query result (Priority: P1) 🎯 MVP

**Goal**: NL question → constrained tool-use AST → parser-as-oracle → workspace/permission-scoped execution →
results with node-id citations; malformed output → 4xx `PARSE_ERROR`, never 500.

**Independent Test**: Submit NL questions to `POST /v1/query/nl`; assert emitted query parses, results equal the
hand-written NovaQL equivalent, results are workspace/permission scoped, and unparseable output → `PARSE_ERROR`.

### Tests for User Story 1

- [ ] T019 [P] [US1] Unit test for the NL→NovaQL compiler in `packages/ai/src/nl-query/compiler.unit.test.ts`
  (stubbed `ModelPort`: valid tool-use → parsed AST; ambiguous → clarification result; malformed → PARSE_ERROR).
- [ ] T020 [US1] **[INV-AI-1]** Oracle-gated-query invariant test in
  `packages/ai/src/nl-query/compiler.invariant.test.ts` — emitted query always parses or yields a 4xx
  `PARSE_ERROR` (never a 500, never an executed unparsed query) over an adversarial output corpus (SC-001/SC-002).
- [ ] T021 [US1] Integration test in `apps/sync-server/src/ai-routes.integration.test.ts` for `POST /v1/query/nl`
  (envelope shape; compiled NovaQL echoed; result equals hand-written equivalent; PARSE_ERROR is 4xx). Shared
  file — also extended by other story integration tasks.

### Implementation for User Story 1

- [ ] T022 [US1] Define the constrained tool-use AST schema mirroring the closed NovaQL grammar in
  `packages/ai/src/nl-query/ast-schema.ts` (Zod/JSON-schema; output not matching → rejected at the boundary)
  (FR-002). Depends on T004.
- [ ] T023 [US1] Implement the compiler in `packages/ai/src/nl-query/compiler.ts` — NL → tool-use → AST, validate
  via the existing `@novaflow/novaql` parser (oracle), produce `PARSE_ERROR` (line/col) on failure, and a
  clarification result when un-groundable (FR-001–FR-003, FR-006). Depends on T007, T022.
- [ ] T024 [US1] Implement scoped execution + result citations in `packages/ai/src/nl-query/compiler.ts` (or a
  sibling `execute.ts`): run the validated AST through the existing executor under the caller's principal/workspace
  and attach deep-linkable node-id citations validated against the result set (FR-004, FR-005, FR-035). Depends on
  T008, T023.
- [ ] T025 [US1] Wire `POST /v1/query/nl` in `apps/sync-server/src/ai-routes.ts` (rate-limited, principal-scoped,
  `{ data, meta }` envelope, error-code mapping) (FR-001, FR-037). Depends on T015, T024.
- [ ] T026 [P] [US1] Add the typed `queryNl` method in `packages/api-client/src/client.ts`. Depends on T017.
- [ ] T027 [P] [US1] Extend `apps/web/src/components/query-console.tsx` with an NL mode that shows the compiled
  NovaQL for transparency and renders citations as deep links; AI failures render the existing error boundary.
  Depends on T026.
- [ ] T028 [P] [US1] Add the `useNlQuery` TanStack Query hook in `apps/web/src/hooks/use-ai.ts`. Depends on T026.

**Checkpoint**: US1 fully functional and independently testable — the NL→AST→execute→cite spine is live (MVP).

---

## Phase 4: User Story 2 — Grounded standup / digest I can trust (Priority: P1)

**Goal**: Narrate ONLY a pre-computed verified-diff set (temporal op-log + audit + forecasting), every claim
cited and validated against that closed set, scheduled delivery via notifications, truthful empty-window output.

**Independent Test**: Seed a known change sequence, request a digest, assert every claim cites a real in-window
caller-visible record and no claim references a change that did not occur.

### Tests for User Story 2

- [ ] T029 [P] [US2] Unit test for the digest narrator in `packages/ai/src/narrative/digest.unit.test.ts`
  (stubbed `ModelPort`: claims with out-of-set citations are dropped; empty window → "no material changes").
- [ ] T030 [US2] **[INV-AI-2]** Citation-set-closure invariant test in
  `packages/ai/src/narrative/narrative-citations.invariant.test.ts` — every surviving claim cites an in-set
  record; empty windows yield zero fabricated claims (SC-003). Depends on T008.

### Implementation for User Story 2

- [ ] T031 [US2] Build the closed verified-diff set in `packages/ai/src/narrative/verified-diff.ts` from
  `@novaflow/temporal` (op-log diffs), `@novaflow/audit` (ledger), and `@novaflow/forecasting`, scoped to the
  caller's workspace + permissions for the requested window (FR-007, FR-009). Depends on T008.
- [ ] T032 [US2] Implement the digest/standup narrator in `packages/ai/src/narrative/digest.ts` — narrate the
  verified diffs, validate every claim's citation against the closed set, drop unciteable claims, produce the
  truthful empty-window narrative (FR-008, FR-011). Depends on T007, T031.
- [ ] T033 [US2] Wire `POST /v1/ai/digest` (on-demand) in `apps/sync-server/src/ai-routes.ts`. Depends on T015,
  T032.
- [ ] T034 [US2] Add scheduled-digest delivery: register the digest job through the existing workflow→
  `@novaflow/notifications` path so a scheduled run generates the correct-window digest and delivers it with
  citations intact (FR-010) in `apps/sync-server/src/ai-routes.ts` (+ optional `narratives` persistence). Depends
  on T033.
- [ ] T035 [P] [US2] Append the optional `narratives` (+ `cites`) migration (carries `workspace_id`) to
  `packages/database/src/migrations.ts` for persisted `Narrative` artifacts (Key Entities). 
- [ ] T036 [US2] Extend the integration test `apps/sync-server/src/ai-routes.integration.test.ts` for
  `/v1/ai/digest` (citations dereference to real in-window records; empty-window → no fabrication; scheduled
  delivery path). Depends on T021, T033.
- [ ] T037 [P] [US2] Add the typed `digest` client method in `packages/api-client/src/client.ts`. Depends on T017.
- [ ] T038 [P] [US2] Create `apps/web/src/components/ai-digest-view.tsx` (digest/standup with dereferenceable
  citation deep links) and add a `useDigest` hook in `apps/web/src/hooks/use-ai.ts`. Depends on T037.

**Checkpoint**: US1 AND US2 both work independently — both P1 stories deliver the MVP trust surface.

---

## Phase 5: User Story 3 — Smart dependency suggestions that can't break the DAG (Priority: P2)

**Goal**: Similarity/edge-context candidates → Tarjan cycle pre-check filter → cycle-safe proposals with
rationale + citation; suggesting never writes; accept goes through the standard edge-creation path (re-validates).

**Independent Test**: Build a graph where some candidate edges would create cycles; request suggestions; assert no
suggested edge forms a cycle (re-run the check) and accepting one yields a valid acyclic edge.

### Tests for User Story 3

- [ ] T039 [US3] **[INV-AI-3]** Cycle-safe / no-side-effect invariant test in
  `packages/ai/src/suggest/dependency-suggester.invariant.test.ts` — every returned suggestion passes the Tarjan
  check; suggesting creates zero edges (SC-004).

### Implementation for User Story 3

- [ ] T040 [US3] Implement the suggester in `packages/ai/src/suggest/dependency-suggester.ts` — derive candidates
  from semantic similarity (search layer) + graph/edge context, run the existing `graph-core` `computeImpact`/
  Tarjan pre-check on each candidate edge, drop cyclic ones, attach rationale + node-id citation, return empty
  when no relevant candidates; proposals only (FR-012–FR-014, FR-016). Depends on T008.
- [ ] T041 [US3] Wire `POST /v1/ai/suggest/dependencies` in `apps/sync-server/src/ai-routes.ts` (proposals only;
  accept is the existing `POST /v1/edges` path which re-validates acyclicity, FR-015). Depends on T015, T040.
- [ ] T042 [US3] Extend `apps/sync-server/src/ai-routes.integration.test.ts` for `/v1/ai/suggest/dependencies`
  (cyclic candidate excluded; no edge created on suggest; accept via `/v1/edges` stays acyclic). Depends on T021,
  T041.
- [ ] T043 [P] [US3] Add the typed `suggestDependencies` client method in `packages/api-client/src/client.ts`.
  Depends on T017.
- [ ] T044 [P] [US3] Create `apps/web/src/components/dependency-suggestions.tsx` (cycle-safe suggestion list with
  rationale; accept → edge create via existing path) and a `useDependencySuggestions` hook in
  `apps/web/src/hooks/use-ai.ts`. Depends on T043.

**Checkpoint**: US3 independently functional — suggestions are provably DAG-preserving and side-effect-free.

---

## Phase 6: User Story 4 — Graph-RAG copilot grounded in edge-walks (Priority: P2)

**Goal**: Retrieve by walking `blocks`/`depends_on`/`part_of` edges from anchor nodes, scope after retrieval,
answer with node-id citations, route quantitative claims through the US1 NL→NovaQL path, and return
"insufficient grounding" when retrieval is empty.

**Independent Test**: Seed a known subgraph; ask a question requiring a specific edge-walk; assert citations match
the edge-walk-reachable nodes, out-of-scope nodes are absent, and any quantitative claim matches a verified query.

### Tests for User Story 4

- [ ] T045 [P] [US4] Unit test for the copilot in `packages/ai/src/copilot/copilot.unit.test.ts` (stubbed
  `ModelPort`: edge-walk citations only; empty retrieval → `INSUFFICIENT_GROUNDING`; quantitative claim routes
  through the NL→NovaQL path).

### Implementation for User Story 4

- [ ] T046 [US4] Implement edge-walk retrieval in `packages/ai/src/copilot/edge-walk-retrieval.ts` — walk
  semantic edges from anchor nodes via `graph-core`, apply workspace/permission scoping AFTER retrieval so
  prompt-injected content cannot escalate (FR-017, FR-018, FR-038). Depends on T008.
- [ ] T047 [US4] Implement the copilot in `packages/ai/src/copilot/copilot.ts` — compose the answer, attach
  node-id citations validated against the retrieved set, route figures through the US1 compiler, and return
  `INSUFFICIENT_GROUNDING` on empty retrieval (FR-019, FR-020). Depends on T024, T046.
- [ ] T048 [US4] Wire `POST /v1/ai/copilot` in `apps/sync-server/src/ai-routes.ts`. Depends on T015, T047.
- [ ] T049 [US4] Extend `apps/sync-server/src/ai-routes.integration.test.ts` for `/v1/ai/copilot` (citations match
  edge-walk; hidden nodes absent; aggregate equals verified query; empty → INSUFFICIENT_GROUNDING). Depends on
  T021, T048.
- [ ] T050 [P] [US4] Add the typed `copilot` client method in `packages/api-client/src/client.ts`. Depends on
  T017.
- [ ] T051 [P] [US4] Create `apps/web/src/components/copilot-panel.tsx` (graph-RAG copilot with deep-link
  citations) and a `useCopilot` hook in `apps/web/src/hooks/use-ai.ts`. Depends on T050.

**Checkpoint**: US4 independently functional — copilot answers are edge-walk-grounded and quantitatively verified.

---

## Phase 7: User Story 5 — AI conflict-card resolver with human confirmation (Priority: P2)

**Goal**: Propose a merged scalar from the Lamport-ordered op history (bounded to the conflicting candidates),
cite the conflicting ops, persist nothing on proposal; confirm applies via the existing CRDT op path + audit +
close-card; reject writes no op and leaves the card open.

**Independent Test**: Create a known scalar conflict with a defined op history; request a proposal; assert it
cites the actual conflicting ops; confirm that the value persists only after human confirmation via the CRDT path.

### Tests for User Story 5

- [ ] T052 [P] [US5] Unit test for the resolver in `packages/ai/src/conflict/conflict-resolver.unit.test.ts`
  (proposed value is bounded to candidates or a justified combination, never arbitrary; cites the conflicting
  ops; persists nothing).

### Implementation for User Story 5

- [ ] T053 [US5] Implement the conflict resolver in `packages/ai/src/conflict/conflict-resolver.ts` — read the
  Lamport-ordered candidates from `@novaflow/conflicts`, propose a merged value constrained to the candidates,
  cite the conflicting ops, persist nothing (FR-021, FR-022). Depends on T007, T008.
- [ ] T054 [US5] Wire `POST /v1/ai/conflicts/:id/proposal` (propose) and the confirm/reject actions in
  `apps/sync-server/src/ai-routes.ts` — confirm applies a new CRDT op via the existing op endpoint/`CrdtService`,
  writes one audit entry attributed to the confirming human, closes the card; reject records rejection, writes no
  op, leaves card open. Confirm carries `Idempotency-Key` (reuse existing middleware) (FR-023, FR-024). Depends on
  T015, T053.
- [ ] T055 [US5] Extend `apps/sync-server/src/ai-routes.integration.test.ts` for the conflict proposal flow
  (propose persists nothing; confirm → exactly one op + one audit entry + card closed; reject → no op, card open).
  Depends on T021, T054.
- [ ] T056 [P] [US5] Add typed `proposeConflictResolution` / `confirm` / `reject` client methods in
  `packages/api-client/src/client.ts`. Depends on T017.
- [ ] T057 [P] [US5] Extend `apps/web/src/components/conflict-card.tsx` with a "Propose resolution" action that
  shows the rationale + cited ops and confirms via the CRDT op path; add a `useConflictProposal` hook in
  `apps/web/src/hooks/use-ai.ts`. Depends on T056.

**Checkpoint**: US5 independently functional — AI proposes, the human confirms, the deterministic CRDT path applies.

---

## Phase 8: User Story 6 — AI workflow author (NL → automation config) (Priority: P3)

**Goal**: NL automation description → structured workflow config validated against the existing schema, inactive
by default, editable, registered/activated only on approval, executing exclusively through the quota-bound
sandbox; un-mappable descriptions → structured "cannot author".

**Independent Test**: Describe an automation; assert the config validates against the workflow schema, is inactive
until approved, and on approval runs only inside the sandbox under standard quotas.

### Tests for User Story 6

- [ ] T058 [P] [US6] Unit test for the author in `packages/ai/src/workflow-author/workflow-author.unit.test.ts`
  (valid description → schema-valid config, inactive; un-mappable → "cannot author"; nothing registered).

### Implementation for User Story 6

- [ ] T059 [US6] Implement the workflow author in `packages/ai/src/workflow-author/workflow-author.ts` — NL →
  structured config validated against the existing `@novaflow/workflow-engine` schema, inactive by default,
  returns a structured "cannot author" result when un-mappable (FR-025, FR-028). Depends on T007.
- [ ] T060 [US6] Wire `POST /v1/ai/workflows/author` (propose) and the approve action in
  `apps/sync-server/src/ai-routes.ts` — approve registers the config to execute ONLY through the existing
  `WorkflowRunner` sandbox under its `Quotas` + deny-by-default `EgressPolicy`, writes one audit entry attributed
  to the approver; nothing executes before approval (FR-026, FR-027). Depends on T015, T059.
- [ ] T061 [US6] Extend `apps/sync-server/src/ai-routes.integration.test.ts` for the author flow (config validates
  + inactive; un-mappable → "cannot author", nothing registered; approved config runs only in sandbox). Depends
  on T021, T060.
- [ ] T062 [P] [US6] Add typed `authorWorkflow` / `approve` client methods in
  `packages/api-client/src/client.ts`. Depends on T017.
- [ ] T063 [P] [US6] Create `apps/web/src/components/workflow-author-dialog.tsx` (review/edit authored config;
  approve to register) and a `useWorkflowAuthor` hook in `apps/web/src/hooks/use-ai.ts`. Depends on T062.

**Checkpoint**: US6 independently functional — the model authors config; the sandbox is the only execution path.

---

## Phase 9: User Story 7 — Risk / slip-radar narratives validated by re-running the engine (Priority: P3)

**Goal**: Run the existing CPM + Monte-Carlo engines, narrate critical path / slip drivers / on-time probability,
validate every quantitative claim by re-running the engine within tolerance (drop unvalidatable), cite
contributing node ids, and produce an honest "on track" narrative when there is no risk.

**Independent Test**: Seed a schedule with a known critical path and forecast; request a narrative; re-run the
engine independently; assert every numeric claim matches the engine and cites the contributing nodes.

### Tests for User Story 7

- [ ] T064 [US7] **[INV-AI-7]** Engine-validated-claims invariant test in
  `packages/ai/src/narrative/slip-radar.invariant.test.ts` — every quantitative claim matches a fresh engine run
  within tolerance; unvalidatable claims are dropped (0 reach the user) (SC-007).

### Implementation for User Story 7

- [ ] T065 [US7] Implement the slip-radar narrator in `packages/ai/src/narrative/slip-radar.ts` — run
  `@novaflow/forecasting` CPM/Monte-Carlo, narrate the outputs, re-run the engine to validate each quantitative
  claim within tolerance and drop unvalidatable ones, cite contributing task/dependency node ids, and produce the
  honest "on track" narrative (FR-029–FR-031). Depends on T007, T008.
- [ ] T066 [US7] Wire `POST /v1/ai/slip-radar` in `apps/sync-server/src/ai-routes.ts`. Depends on T015, T065.
- [ ] T067 [US7] Extend `apps/sync-server/src/ai-routes.integration.test.ts` for `/v1/ai/slip-radar` (claims match
  a fresh engine run; slip drivers cite node ids; no-risk → "on track"). Depends on T021, T066.
- [ ] T068 [P] [US7] Add the typed `slipRadar` client method in `packages/api-client/src/client.ts`. Depends on
  T017.
- [ ] T069 [P] [US7] Create `apps/web/src/components/slip-radar-narrative.tsx` (engine-validated risk narrative)
  and a `useSlipRadar` hook in `apps/web/src/hooks/use-ai.ts`. Depends on T068.

**Checkpoint**: All seven user stories independently functional.

---

## Phase 10: Polish & Cross-Cutting Concerns

**Purpose**: The cross-feature safety invariants (workspace isolation, permission containment, deterministic
write path), the prompt-injection red-team pass, and consistency wiring across all AI endpoints.

- [ ] T070 [INFRA] **[INV-AI-4]** Workspace-isolation invariant test across ALL AI endpoints in
  `apps/sync-server/src/ai-tenant-scope.invariant.test.ts` — zero cross-workspace nodes/ids appear in any answer,
  citation, or suggestion (SC-005). Depends on the user-story routes (T025, T033, T041, T048, T054, T060, T066).
- [ ] T071 [INFRA] **[INV-AI-5]** Permission-containment invariant test in
  `apps/sync-server/src/ai-authz.invariant.test.ts` — AI never returns a node the caller could not have queried
  directly, across all endpoints (SC-005). Depends on the user-story routes.
- [ ] T072 [INFRA] **[INV-AI-6]** Deterministic-path-only-persistence invariant test in
  `apps/sync-server/src/ai-write-path.invariant.test.ts` — conflict resolutions and workflow registrations reach
  persistence only via the CRDT op path / sandbox; each state-changing accept emits exactly one attributed audit
  entry (SC-006). Depends on T054, T060.
- [ ] T073 [P] [INFRA] Prompt-injection red-team corpus + test in
  `packages/ai/src/grounding/prompt-injection.invariant.test.ts` — retrieved node content that tries to redirect
  the model cannot escalate beyond the caller's workspace/permissions (FR-038, §Quality Gates adversarial slice).
  Depends on T046.
- [ ] T074 [P] [INFRA] Model-unavailable / timeout edge-case test in
  `apps/sync-server/src/ai-routes.integration.test.ts` — provider failure/timeout returns `AI_UNAVAILABLE` (4xx,
  never 500); UI renders the error boundary (SC-008). Depends on T021, all routes.
- [ ] T075 [P] [POLISH] Author `specs/059-ai-layer/quickstart.md` — how to run an NL query, request a digest,
  accept a suggestion, and configure the model tier / Anthropic API key.
- [ ] T076 [POLISH] Run the full gate (`pnpm turbo run typecheck lint build` + Vitest `unit`/`integration`/
  `invariants`) and resolve any failures across the new `packages/ai`, `apps/sync-server`, `apps/web` surfaces.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup — BLOCKS all user stories (model port, tier config, citation
  oracle, durable rate limiter, error codes, AI router shell, client wiring).
- **User Stories (Phases 3–9)**: All depend on Foundational completion. Then:
  - US1 (P1) and US2 (P1) are the MVP; US2's narrator and US7's are sibling files in `narrative/` (parallel-safe).
  - US4 (P2) depends on US1's compiler (T024) for query-verified figures.
  - US3, US5, US6, US7 depend only on Foundational + their own slices.
- **Polish (Phase 10)**: The cross-endpoint invariants (T070–T072) and edge-case tests depend on the relevant
  user-story routes being wired.

### Critical path (longest chain)

T001 → T004 → T007 → T022 → T023 → T024 → T025 → T047 (US4 reuses US1 compiler) → T070/T071 → T076.

### User Story Dependencies

- **US1 (P1)**: Foundational only — the spine every other story reuses.
- **US2 (P1)**: Foundational only — independent of US1 at runtime.
- **US3 (P2)**: Foundational only.
- **US4 (P2)**: Foundational + US1 (routes quantitative claims through the compiler, T024).
- **US5 (P2)**: Foundational only.
- **US6 (P3)**: Foundational only.
- **US7 (P3)**: Foundational only (sibling of US2 in `narrative/`).

### Within Each User Story

- The named invariant/unit test is written first and must FAIL before implementation.
- Domain logic in `packages/ai` before the route in `apps/sync-server`.
- Route before the integration test that exercises it.
- Client method (`packages/api-client`) before the web component/hook (`apps/web`).

## Parallel Opportunities

- **Setup**: T003 [P] runs alongside T001–T002.
- **Foundational**: T005/T006 (tier), T009 (citation unit), T016 (metrics), T017 (client) are [P] — different
  files. T010→T011→T012→T013→T018 is the durable-usage serial chain.
- **Across stories (after Foundational)**: with capacity, US1, US2, US3, US5, US6, US7 can proceed in parallel by
  different developers; US4 waits on US1's T024. The seven `packages/ai` capability files live in separate
  subfolders (`nl-query/`, `narrative/`, `suggest/`, `copilot/`, `conflict/`, `workflow-author/`) so their
  implementation tasks are mutually [P].
- **Within a story**: all client-method tasks (T026, T037, T043, T050, T056, T062, T068) are [P] only relative to
  other stories — within one story the client method precedes its web component/hook. The web components are all
  distinct files and run [P] across stories.
- **Shared serialization point**: `apps/sync-server/src/ai-routes.ts` (route registration) and
  `apps/sync-server/src/ai-routes.integration.test.ts` (shared integration file) and
  `packages/api-client/src/client.ts` (shared client) are touched by every story — tasks editing them are NOT [P]
  with each other and should be sequenced or merged carefully.
- **Polish**: T073, T074, T075 are [P]; T070/T071/T072 depend on multiple routes; T076 is last.

---

## Notes

- [P] = different files, no dependencies.
- DB-backed integration/invariant tests skip cleanly when `TEST_DATABASE_URL` is unset (constitution §Quality Gates).
- The model is always stubbed/recorded in tests — no live Anthropic calls in the gate.
- Commit after each task or logical group; the gate must stay green.
