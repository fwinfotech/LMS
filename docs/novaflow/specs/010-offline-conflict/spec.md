# Feature Specification: Conflict Cards for Unresolvable Scalar Merges

**Feature Branch**: `010-offline-conflict`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "Conflict Cards for unresolvable scalar merges (Art. IV, V, PRD §6.6–6.7). When a rule flags competing offline scalar writes as incompatible, surface them as a single Conflict Card with both values, authors, devices, timestamps, and an owner — instead of silently last-write-wins merging. The owner reviews open cards in a Unified Inbox and resolves each with mine / theirs / a manual merge, recording an audit entry."

## User Scenarios & Testing *(mandatory)*

<!--
  NovaFlow's scalar registers (status, assignee, due) are last-write-wins by Lamport timestamp with a
  server-seq tiebreak (`@novaflow/crdt` resolveScalar). That converges every replica deterministically,
  but for a small class of fields a silent LWW merge would lose a human decision — two people racing
  offline to set the same task's status to different values. The constitution (Art. IV) requires that
  "unresolvable scalar intents produce exactly one Conflict Card with an owner and an audit entry."
  This feature is the domain engine that decides — per a pluggable rule — whether competing writes
  auto-LWW or open a Conflict Card, surfaces open cards as a per-owner Unified Inbox, and resolves a
  card exactly once with an audited choice. It is a framework-agnostic package (`@novaflow/conflicts`)
  with an in-memory store for v1; no HTTP route or UI ships in this slice.
-->

### User Story 1 - Surface an unresolvable scalar conflict instead of silently merging (Priority: P1)

When two members edit the same node's scalar field offline (e.g. Alice sets `status = done`, Bob sets
`status = blocked`) and their writes reconcile on reconnect, a plain CRDT LWW merge would deterministically
pick one value and silently drop the other — losing a human decision. This story routes those competing
writes through a conflict rule: if the rule deems them incompatible, the system opens **exactly one**
Conflict Card carrying both candidate values with their authors, devices, timestamps and client ids, and an
owner — rather than dropping anything. If the rule does *not* flag a conflict (the values agree, or the
field is one where LWW is acceptable), the writes auto-resolve via the existing CRDT LWW register and no
card is created.

**Why this priority**: This is the constitutional core (Art. IV) and the headline of PRD §6.7 — the
difference between "we silently lost your edit" and "we asked you which one was right." It is the hard
dependency of Story 2 (there is no inbox without cards) and the reason the feature exists. Without it,
offline scalar races are invisible data loss.

**Independent Test**: Construct two attributed writes with distinct values for the same node+field, run
`detect()` with the default `distinctValuesRule`, and confirm the result is a `conflict` carrying both
values, both authors, and the named owner; construct two writes with the *same* value and confirm the
result is `resolved` with the LWW value and no card. Delivers value on its own: the silent-loss path is
closed for the flagged field class.

**Acceptance Scenarios**:

1. **Given** two attributed scalar writes for node `n1` field `status` with distinct values (`done` by
   Alice, `blocked` by Bob), **When** `detect()` runs with `distinctValuesRule`, **Then** the result is a
   `conflict` whose card has `status: 'open'`, `candidates` equal to `[done, blocked]` (preserving each
   author, device, timestamp and client id), and the supplied `owner`.
2. **Given** two attributed writes for the same node+field that carry the *same* value, **When** `detect()`
   runs with `distinctValuesRule`, **Then** the result is `resolved` with the LWW-resolved value and **no**
   Conflict Card is created (the owner's inbox stays empty).
3. **Given** an already-open card for node `n1` field `status`, **When** `detect()` is called again for the
   same node+field with competing writes, **Then** the **same** card is returned (same `id`) — never a
   duplicate — and the owner's inbox still contains exactly one card (deduped per node+field).
4. **Given** competing writes, **When** the card is opened, **Then** each candidate retains its `author`,
   `device`, `at` timestamp and `clientId`, so the eventual reviewer can see who set what, on which device,
   and when (PRD §6.7).

---

### User Story 2 - Review and resolve open cards from a Unified Inbox, with an audit trail (Priority: P1)

The card's owner needs to see the open conflicts assigned to them and decide each one. This story exposes a
per-owner **Unified Inbox** of open cards (`inboxFor(owner)`), and a `resolve()` operation that takes the
owner's choice — keep **mine**, take **theirs**, or apply a manual **merge** value — and: records the
chosen value with who resolved it and when, writes **exactly one** audit event (`conflict.resolved`)
through the `AuditPort`, marks the card `resolved`, and removes it from the per-node+field dedup index so a
later competing write can open a fresh card. A card that is already resolved cannot be resolved again — a
second attempt is rejected.

**Why this priority**: A surfaced conflict with no way to clear it is just a permanent alert. Resolution
plus an audit entry is the other half of the Art. IV / Art. V requirement ("an owner and an audit entry")
and PRD §6.6's reviewable, auditable inbox. P1 alongside Story 1 because the feature is only useful when a
card can be both raised and cleared.

**Independent Test**: Open a card via `detect()`, call `inboxFor(owner)` and confirm the card is listed;
call `resolve(card, 'theirs', owner)` and confirm the card is `resolved` with the other party's value, that
exactly one `conflict.resolved` audit event was recorded, and that the owner's inbox is now empty; call
`resolve()` on the same card again and confirm it is rejected with a `ConflictError`.

**Acceptance Scenarios**:

1. **Given** an open card owned by Alice, **When** `inboxFor('alice')` is called, **Then** the card is
   returned; and cards owned by another principal, or already-resolved cards, are not returned.
2. **Given** an open card with candidates `done` (Alice) and `blocked` (Bob), **When** Alice resolves with
   `theirs`, **Then** the resolution value is Bob's `blocked`, the card becomes `resolved`, and the card's
   `resolution` records `{ value, resolvedBy: 'alice', choice: 'theirs', at }`.
3. **Given** Alice resolves with `mine`, **When** the resolution is computed, **Then** the value is Alice's
   own candidate (the candidate authored by the resolver), and the card is `resolved` with `choice: 'mine'`.
4. **Given** Alice resolves with a manual `{ merge: <value> }`, **When** the resolution is computed, **Then**
   the resolution value is the supplied merge value and `choice: 'merge'`.
5. **Given** any resolution, **When** `resolve()` completes, **Then** **exactly one** audit event is
   recorded via the `AuditPort` with `action: 'conflict.resolved'`, `target` the node id, and a payload
   carrying the `cardId`, `field`, chosen `choice`, and the resolved `value`.
6. **Given** a card that is already `resolved`, **When** `resolve()` is called on it again, **Then** the
   call is rejected with a `ConflictError` ("Conflict already resolved") — resolution is idempotent and a
   card cannot be re-resolved.
7. **Given** a card is resolved, **When** resolution completes, **Then** the card is removed from the
   open-by-node+field index, so a subsequent competing write for that node+field can open a fresh card.

---

### Edge Cases

- **A second competing write arrives while a card is already open** (same node+field): the existing open
  card is returned, not a duplicate — the inbox keeps exactly one card per node+field. (US1-3.)
- **Writes agree (same value)**: the rule does not flag a conflict; `detect()` returns the LWW-resolved
  value and no card is created. A single write likewise does not flag.
- **`resolve('mine')` when the resolver authored no candidate**: falls back to the first candidate's value
  so resolution still produces a definite value rather than throwing.
- **`resolve('theirs')` when every candidate was authored by the resolver**: falls back to the last
  candidate's value, so "theirs" always yields a definite value.
- **Resolving a non-existent card id**: rejected with a `NotFoundError` (`Conflict card <id> not found`).
- **Re-resolving an already-resolved card**: rejected with a `ConflictError`; the prior resolution and its
  single audit entry stand (no second audit event).
- **Custom conflict rule**: callers may pass any `ConflictRule<T>` (a predicate over the candidates) — e.g.
  a field-specific policy — instead of the default `distinctValuesRule`; the auto-LWW vs. card decision is
  entirely rule-driven.
- **Empty / no writes**: with no competing writes the default rule does not flag a conflict and the LWW
  resolver returns `undefined` — no card.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST decide, per a supplied `ConflictRule`, whether a set of competing scalar
  writes for one node+field is auto-resolvable (LWW) or an unresolvable conflict that must be surfaced.
- **FR-002**: When the rule does **not** flag a conflict, `detect()` MUST auto-resolve via the existing CRDT
  scalar LWW register (`@novaflow/crdt` `resolveScalar`) and return the resolved value, creating no card.
- **FR-003**: When the rule **does** flag a conflict, `detect()` MUST open a Conflict Card carrying every
  candidate's value, author, device, timestamp (`at`) and `clientId`, an `owner`, status `open`, a
  `createdAt`, a generated `id`, and the `workspaceId`+`nodeId`+`field` it concerns.
- **FR-004**: A forced conflict MUST yield **exactly one** card per node+field: a repeat `detect()` for an
  already-open node+field MUST return the existing open card (same `id`), never a duplicate (deduped via an
  open-by-node+field index).
- **FR-005**: The system MUST expose a per-owner **Unified Inbox** (`inboxFor(owner)`) returning the cards
  owned by that principal whose status is `open` — excluding cards owned by others and already-resolved
  cards.
- **FR-006**: The system MUST resolve a card by an owner-supplied choice of `mine`, `theirs`, or
  `{ merge: value }`, computing the resolved value as: the resolver-authored candidate (`mine`, falling back
  to the first candidate), a non-resolver candidate (`theirs`, falling back to the last candidate), or the
  supplied merge value (`merge`).
- **FR-007**: On resolution the system MUST record the outcome on the card as
  `resolution: { value, resolvedBy, choice, at }` and set the card status to `resolved`.
- **FR-008**: Each resolution MUST record **exactly one** audit event through the injected `AuditPort` with
  `action: 'conflict.resolved'`, `target` set to the node id, and a payload containing the `cardId`,
  `field`, chosen `choice`, and resolved `value` (Art. V — nothing is resolved without an audit entry).
- **FR-009**: Resolution MUST be idempotent in the sense that a card cannot be re-resolved: a `resolve()`
  call against an already-`resolved` card MUST be rejected with a `ConflictError` and MUST NOT emit a second
  audit event.
- **FR-010**: A `resolve()` call against an unknown card id MUST be rejected with a `NotFoundError`.
- **FR-011**: On resolution the card MUST be removed from the open-by-node+field dedup index, so a
  subsequent competing write for the same node+field can open a fresh card (FR-004 applies only to *open*
  cards).
- **FR-012**: The conflict decision MUST be rule-pluggable: callers supply a `ConflictRule<T>` predicate; a
  default `distinctValuesRule` MUST flag a conflict when the candidates carry two or more distinct values
  and MUST NOT flag when they agree or when there is a single write.
- **FR-013**: Card ids and timestamps MUST be injectable for determinism (an `idGen` defaulting to UUIDv7
  and a `Clock` defaulting to the system clock), so the engine is testable with fixed inputs.
- **FR-014**: The package MUST be a framework-agnostic domain package depending only on
  `@novaflow/crdt` and `@novaflow/shared-kernel` — no HTTP, persistence, or UI dependency (Principle X).

### Key Entities *(include if feature involves data)*

- **AttributedWrite** — a competing scalar write enriched for the card: a CRDT `ScalarWrite<T>` (`value`,
  `lamport`, `serverSeq`, `clientId`) plus `author`, `device`, and an `at` timestamp (PRD §6.7 authorship).
- **Candidate** — the per-card snapshot of one competing write: `value`, `author`, `device`, `at`,
  `clientId`. Derived from an `AttributedWrite` via `toCandidate`.
- **ConflictCard** — the surfaced conflict: `id`, `workspaceId`, `nodeId`, `field`, an array of
  `candidates`, an `owner`, a `status` (`open` | `resolved`), `createdAt`, and an optional `resolution`.
  Deduped per node+field while open.
- **Resolution** — the recorded outcome on a resolved card: `value`, `resolvedBy`, `choice`
  (`mine` | `theirs` | `merge`), and `at`.
- **ConflictRule** — a predicate `(candidates) => boolean` deciding conflict vs. auto-LWW; default
  `distinctValuesRule`.
- **AuditPort** — the outbound port for recording a resolution audit event (`record({ workspaceId, action,
  target, payload })`); the conflicts package does not know the audit implementation (Art. V, Principle X).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of rule-flagged offline scalar races for a given node+field produce **exactly one**
  Conflict Card (no duplicates), and **0%** silently drop a competing value.
- **SC-002**: 100% of resolutions record **exactly one** `conflict.resolved` audit event; re-resolving a
  card produces **0** additional audit events and is rejected.
- **SC-003**: A card owner can enumerate their open conflicts in a single call (`inboxFor`) and resolve each
  in one call (`resolve`) with a definite value for every choice (`mine` / `theirs` / `merge`) in 100% of
  cases — including the degenerate authorship fallbacks.
- **SC-004**: When the rule does not flag a conflict, the merge stays a deterministic CRDT LWW resolution
  (matching `resolveScalar`) and creates **0** cards.
- **SC-005**: The named safety invariant `CONFLICT-CARDS` (one card per forced conflict; nothing silently
  dropped; resolution audited and idempotent) is proven by a passing invariant test in the gate.

## Assumptions

- **In-memory store for v1.** Cards and the open-by-node+field index live in process memory
  (`Map`s in `ConflictService`). A durable, DB-backed inbox and node activity-log wiring are an explicit
  follow-up (per the commit note and the constitution's "durable conflict inboxes" requirement); this slice
  ships the engine and its invariant, not the persistence.
- **No HTTP route or UI in this slice.** `@novaflow/conflicts` is a domain package consumed in-process; no
  `/v1` route, no web/mobile surface, and no `apps/sync-server` wiring is added here. Surfacing the inbox
  over the API and in the client is downstream work.
- **The AuditPort is injected, not implemented here.** This package defines the port and asserts exactly-one
  audit on resolution; binding it to the real append-only `@novaflow/audit` log (019-audit) is integration
  done by the consumer.
- **LWW reuse, not reinvention.** Auto-resolution delegates to `@novaflow/crdt` `resolveScalar` (Lamport ts,
  server-seq tiebreak, client-id final tiebreak); this feature adds the *decision to surface*, not a new
  merge algorithm.
- **The default rule is `distinctValuesRule`** (2+ distinct values ⇒ conflict). Field-specific policies are
  supported by passing a custom `ConflictRule`; choosing which fields use which rule is a caller concern.
- **Workspace isolation is structural, not enforced here.** A card carries its `workspaceId` and `inboxFor`
  filters by owner; cross-workspace isolation is enforced by the consumers/repositories that will persist
  and serve cards (Art. II), not by this in-memory engine.
- Safety invariant guarding this feature: **CONFLICT-CARDS** — a forced conflict yields exactly one card,
  nothing is silently dropped, and resolution is audited and idempotent (constitution Principles IV and V),
  proven by `packages/conflicts/src/conflict-cards.invariant.test.ts`.
