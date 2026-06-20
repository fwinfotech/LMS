# Feature Specification: Shared Kernel — Pure Building Blocks Every Layer Inherits

**Feature Branch**: `002-shared-kernel`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "Shared kernel: the pure, zero-infrastructure building blocks every NovaFlow layer inherits — time-sortable id generation, a typed domain-error taxonomy with a code→HTTP-status map, a `Result` type, an injectable clock, a Lamport clock with order-independent LWW resolution, and the `{ data, meta }` / `{ error, meta }` API envelope. This is the trust spine the rest of the monorepo stands on."

## User Scenarios & Testing *(mandatory)*

<!--
  NovaFlow is graph-native, real-time, multi-tenant, append-only. Those guarantees are only as good as the
  primitives every layer agrees on: how an id is shaped, how an error becomes an HTTP status, how two
  replicas resolve a concurrent scalar write to the same value. `@novaflow/shared-kernel` is that agreement
  — a single dependency-free package, with no infrastructure of its own, that the domain packages
  (graph-core, crdt, permissions, conflicts, …), the sync-server, and the clients all import. It owns no
  state, talks to no database, and frames no HTTP — it is the vocabulary everything else speaks.
-->

### User Story 1 - Deterministic, time-sortable identifiers every package agrees on (Priority: P1)

Every layer of NovaFlow — graph nodes and edges, CRDT ops, audit entries, idempotency keys — needs a single
id shape it can mint and validate. That shape must sort by creation time (so Postgres index locality stays
good and history is naturally ordered) and must be generatable deterministically in a test so the same input
produces the same id. The shared kernel provides `uuidv7(opts)` — a UUIDv7 with a 48-bit unix-millisecond
prefix and an injectable time and randomness source — and `isUuid(value)`, a type-guard that recognizes a
well-formed UUID.

**Why this priority**: This is the most-imported primitive in the monorepo. Without one agreed id shape,
every package would invent its own, and time-sortability (the property that keeps the append-only `crdt_ops`
and the graph indexes fast) could not be assumed cross-layer. It is a hard dependency of the database
foundation, the CRDT op stream, and idempotency keys.

**Independent Test**: Call `uuidv7({ now, random })` with a fixed clock and a fixed random source, confirm
`isUuid` accepts the result, that its version nibble is `7` and its variant nibble is one of `8/9/a/b`, that
5000 unseeded generations are all distinct, that ids minted at later timestamps sort lexicographically after
earlier ones, and that `isUuid` rejects non-strings and malformed strings.

**Acceptance Scenarios**:

1. **Given** a fixed time of `1_700_000_000_000` and `random: () => 0.5`, **When** `uuidv7` is called,
   **Then** the result passes `isUuid`, its 15th character (the version nibble) is `7`, and its 20th
   character (the variant nibble) is one of `8`, `9`, `a`, `b`.
2. **Given** 5000 calls to `uuidv7()` with the default clock and randomness, **When** the results are
   collected into a set, **Then** the set contains 5000 distinct ids (no collision).
3. **Given** three ids minted at strictly increasing `now` values, **When** the three ids are sorted
   lexicographically, **Then** they come out in mint order (earliest first) — the time-sortable prefix holds
   regardless of the random tail.
4. **Given** the values `'nope'`, `42`, and `undefined`, **When** each is passed to `isUuid`, **Then**
   `isUuid` returns `false` for all three (it requires a string matching the canonical UUID pattern).

---

### User Story 2 - One typed error taxonomy that maps cleanly to HTTP (Priority: P1)

Application and domain code must be able to fail in a way the API boundary can turn into a precise,
machine-readable HTTP response — never a bare 500 for bad input. The shared kernel provides an abstract
`DomainError` carrying a stable `code` and an `httpStatus`, plus a concrete subclass per failure mode
(`ValidationFailedError` → 422, `UnauthorizedError` → 401, `ForbiddenError`/`ConsentRequiredError` → 403,
`NotFoundError` → 404, `ConflictError`/`InvalidStateTransitionError` → 409, `RateLimitedError`/
`QuotaExceededError` → 429, `ParseError` → 422, `INTERNAL`). `ParseError` additionally carries a precise
`line` and `column` so parser/query errors point at the offending position. `isDomainError(err)` lets the
HTTP layer recognize a domain failure and read its `code`/`httpStatus` rather than inventing one.

**Why this priority**: Constitution Principle IX (API & error discipline) requires machine-readable error
codes, precise parser errors, and "never a 500 for bad input." Every route and every domain operation
depends on this taxonomy existing exactly once, in one place, so presentation never has to map a status code
by hand.

**Independent Test**: Construct each concrete error, assert its `code` and `httpStatus` match the documented
map, assert `err.name` equals its constructor name (so logs identify the class), assert `isDomainError` is
`true` for each and `false` for a plain `Error`, and assert a `ParseError(message, line, col)` exposes
`line`, `column`, and `details = { line, column }`.

**Acceptance Scenarios**:

1. **Given** a `ValidationFailedError`, an `UnauthorizedError`, a `ForbiddenError`, a `NotFoundError`, a
   `ConflictError`, and a `RateLimitedError`, **When** each exposes `code` and `httpStatus`, **Then** they
   are `VALIDATION_FAILED`/422, `UNAUTHORIZED`/401, `FORBIDDEN`/403, `NOT_FOUND`/404, `CONFLICT`/409, and
   `RATE_LIMITED`/429 respectively.
2. **Given** any concrete `DomainError`, **When** its `name` is read, **Then** it equals the subclass
   constructor name (e.g. `'NotFoundError'`), so logs and serializers identify the failure class.
3. **Given** a `ParseError('unexpected token', 3, 12)`, **When** its fields are read, **Then** `line` is `3`,
   `column` is `12`, `details` equals `{ line: 3, column: 12 }`, and `httpStatus` is `422`.
4. **Given** a plain `new Error('plain')`, **When** it is passed to `isDomainError`, **Then** the result is
   `false`; and given any `DomainError`, `isDomainError` returns `true` (narrowing the type for the caller).

---

### User Story 3 - Order-independent last-write-wins resolution for CRDT scalars (Priority: P1)

NovaFlow's scalar node/edge metadata (status, assignee, due) is last-write-wins by Lamport timestamp. For two
replicas to converge to the *same* value after syncing in any order, the resolution function must be a total
order and must be independent of the order writes arrive in. The shared kernel provides `LamportClock`
(`tick` to stamp a local event, `observe` to advance past a remote value, `value` to read the counter),
`compareLamport` (a total order: higher `lamport` wins, ties broken by `clientId`), and `resolveLww(writes)`,
which folds a set of `{ value, ts }` writes down to the single winning value (or `undefined` for an empty
set). This is the pure, order-independent convergence primitive the `@novaflow/crdt` package builds its
scalar registers on.

**Why this priority**: Constitution Principle IV (CRDT correctness) requires deterministic, order-independent
merges for scalars. This is the package's headline safety property and the reason `006`/`@novaflow/crdt`
exists at all — it is shipped here with the named convergence invariant test, and depending on it lets the
storage layer add only the server-seq tiebreak on top.

**Independent Test**: Build a fixed set of four writes with a deliberate Lamport tie broken by `clientId`,
enumerate all 24 arrival permutations, and assert `resolveLww` returns the identical winner for every one;
assert `resolveLww([])` is `undefined`; assert `LamportClock.tick` increments monotonically, `observe`
advances past a higher remote value, and `compareLamport` orders by `lamport` then `clientId`.

**Acceptance Scenarios**:

1. **Given** four LWW writes whose highest Lamport is shared by two clients `'a'` and `'b'` (so the tiebreak
   decides), **When** `resolveLww` is run over all 24 permutations of arrival order, **Then** it returns the
   identical winner (`'in_progress'`, written by the higher `clientId` `'b'`) every single time —
   convergence is independent of order.
2. **Given** an empty write set, **When** `resolveLww([])` is called, **Then** the result is `undefined`
   (there is no value to converge on).
3. **Given** a fresh `LamportClock('a')`, **When** `tick` is called twice, **Then** it returns `lamport` `1`
   then `2` (monotonic); and **Given** a clock at `1` that `observe`s a remote `10`, **When** it next
   `tick`s, **Then** it returns `11` (it advanced past the remote value).
4. **Given** two timestamps with the same `lamport` and different `clientId`, **When** `compareLamport` is
   applied, **Then** the lower `clientId` orders before the higher; and given equal `lamport` and equal
   `clientId`, `compareLamport` returns `0`.

---

### User Story 4 - A uniform response envelope and a `Result` type for boundary plumbing (Priority: P2)

Constitution Principle IX requires that *every* API response be either `{ data, meta }` or `{ error, meta }`,
so clients can unwrap `.data` and map `{ error: { code } }` to a typed error uniformly. The shared kernel
provides `envelope(data, meta?)` and `errorEnvelope(code, message, details?, meta?)` builders (and their
`DataEnvelope`/`ErrorEnvelope`/`ErrorBody`/`Meta` types). It also provides a `Result<T, E>` discriminated
union with `Ok`/`Err` constructors, `isOk`/`isErr` guards, `unwrap` (returns the value or throws the error),
and `map` (transforms an `Ok`, passes an `Err` through) — for the boundaries that prefer explicit
success/failure values over throwing.

**Why this priority**: It is the shared shape the API layer and clients agree on, but it is plumbing that the
route/transport layers consume; it carries no safety invariant of its own. P2 relative to the id, error, and
convergence primitives, which are depended on more deeply.

**Independent Test**: Call `envelope(x)` and confirm it returns `{ data: x, meta: {} }`; call
`errorEnvelope(code, message)` and confirm it returns `{ error: { code, message }, meta: {} }`, and with
`details` that the `details` field is included; for `Result`, confirm `Ok(v)` is `isOk` and `unwrap`s to `v`,
`Err(e)` is `isErr` and `unwrap` throws `e`, and `map` transforms an `Ok` value while passing an `Err`
through unchanged.

**Acceptance Scenarios**:

1. **Given** a value `x`, **When** `envelope(x)` is called with no meta, **Then** the result is
   `{ data: x, meta: {} }`; **and** `errorEnvelope('CODE', 'message')` returns
   `{ error: { code: 'CODE', message: 'message' }, meta: {} }`, omitting `details` when none is supplied and
   including it when one is.
2. **Given** `Ok(3)`, **When** `isOk` and `unwrap` are applied, **Then** `isOk` is `true` and `unwrap`
   returns `3`.
3. **Given** `Err(new Error('boom'))`, **When** `isErr` and `unwrap` are applied, **Then** `isErr` is `true`
   and `unwrap` throws an error whose message is `'boom'`.
4. **Given** `map(Ok(2), n => n * 10)`, **When** the result is unwrapped, **Then** it is `20`; and given
   `map(Err(e), fn)`, the original `Err(e)` is passed through unchanged (`fn` is not applied).

---

### User Story 5 - An injectable clock so time is deterministic under test (Priority: P2)

No domain or application code in NovaFlow should read the wall clock directly — that makes time-dependent
behavior untestable. The shared kernel provides a `Clock` port (`now(): Date`), a `systemClock` that reads
the real clock, and `fixedClock(at)` which freezes time at a given `Date`/string/number. Code that needs the
current time accepts a `Clock` and is handed `systemClock` in production and `fixedClock(...)` in tests.

**Why this priority**: It is a small but pervasive testability primitive supporting the testing discipline
(injectable time) the rest of the system relies on. P2 because it has no standalone safety property — it
exists to make other features' time-dependent behavior deterministic.

**Independent Test**: Construct `fixedClock('2026-06-20T00:00:00Z')` and confirm `now()` returns that exact
instant on every call; confirm `systemClock.now()` returns a `Date`; confirm `fixedClock` accepts a `Date`,
an ISO string, and an epoch-millisecond number equivalently.

**Acceptance Scenarios**:

1. **Given** `fixedClock(at)` for some instant `at`, **When** `now()` is called repeatedly, **Then** every
   call returns the same `Date` equal to `at` (time does not advance).
2. **Given** `systemClock`, **When** `now()` is called, **Then** it returns a `Date` reflecting the real
   current time.
3. **Given** the same instant expressed as a `Date`, an ISO string, and an epoch-millisecond number, **When**
   each is passed to `fixedClock`, **Then** all three produce a clock returning the same `now()`.

---

### Edge Cases

- **`uuidv7` with an extreme or fractional `now`**: the millisecond value is floored and the low 48 bits are
  taken (`padStart(12,'0').slice(-12)`), so a fractional or out-of-range timestamp still yields a
  well-formed, `isUuid`-passing string rather than throwing.
- **`isUuid` on a non-string**: returns `false` (it checks `typeof === 'string'` before testing the pattern);
  it never throws on `undefined`, numbers, or objects.
- **`ParseError` at the start of input**: `line`/`column` of `0` are carried faithfully into `details`; the
  type does not coerce or default the position.
- **`resolveLww` with a single write**: returns that write's value; with an empty set, returns `undefined`
  (the documented "no value to converge on" case) rather than throwing.
- **Lamport tie on identical `lamport` and `clientId`**: `compareLamport` returns `0` — `resolveLww` keeps
  the first-seen of two truly indistinguishable writes, but such writes carry the same value by construction
  in the CRDT layer, so convergence is unaffected.
- **`LamportClock.observe` of a value below the current counter**: `Math.max` keeps the current counter — a
  stale remote value never rewinds local time.
- **`errorEnvelope` with no `details`**: the `details` key is omitted from the error body entirely (not set
  to `undefined`), keeping the wire shape clean.
- **`unwrap` of an `Err`**: throws the carried error value verbatim — it is the explicit "fail at this
  boundary" escape hatch, not a silent default.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The kernel MUST provide `uuidv7(opts?)` that generates a UUIDv7 with a 48-bit unix-millisecond
  timestamp prefix, version nibble `7`, and a variant nibble in `8`–`b`, formatted as a canonical hyphenated
  UUID string.
- **FR-002**: `uuidv7` MUST accept an injectable `now` (epoch ms) and `random` (`() => number` in `[0,1)`)
  so id generation is deterministic in tests, defaulting to `Date.now()` and `Math.random` respectively.
- **FR-003**: Ids minted at increasing timestamps MUST sort lexicographically in mint order (the
  time-sortable prefix), independent of the random tail.
- **FR-004**: The kernel MUST provide `isUuid(value)` — a type-guard returning `true` only for a string
  matching the canonical UUID pattern and `false` for non-strings or malformed strings (never throwing).
- **FR-005**: The kernel MUST provide an abstract `DomainError` base carrying a readonly `code: ErrorCode`,
  a readonly `httpStatus: number`, an optional `details` record, and a `name` set to the concrete subclass
  name.
- **FR-006**: The kernel MUST provide a concrete `DomainError` subclass per failure mode with a fixed
  `code`→`httpStatus` mapping: `VALIDATION_FAILED`/422, `UNAUTHORIZED`/401, `FORBIDDEN`/403,
  `CONSENT_REQUIRED`/403, `NOT_FOUND`/404, `CONFLICT`/409, `INVALID_STATE_TRANSITION`/409,
  `RATE_LIMITED`/429, `QUOTA_EXCEEDED`/429, and `PARSE_ERROR`/422.
- **FR-007**: `ParseError` MUST carry a precise `line` and `column`, and surface them in `details` as
  `{ line, column }`, so parser/query failures point at the offending position (never a 500 for bad input).
- **FR-008**: The kernel MUST provide `isDomainError(err)` — a type-guard that is `true` for any
  `DomainError` instance and `false` for a plain `Error` — so the HTTP boundary can map `code`/`httpStatus`
  rather than inventing a status.
- **FR-009**: The kernel MUST provide a `Result<T, E = Error>` discriminated union with `Ok(value)` /
  `Err(error)` constructors, `isOk` / `isErr` guards, `unwrap` (returns the value or throws the error), and
  `map` (transforms an `Ok`, passes an `Err` through unchanged).
- **FR-010**: The kernel MUST provide a `Clock` port (`now(): Date`), a `systemClock` reading the real clock,
  and `fixedClock(at)` that freezes time at a given `Date` / ISO string / epoch-millisecond number, so code
  under test never reads the wall clock directly.
- **FR-011**: The kernel MUST provide a `LamportClock(clientId, start?)` with `tick()` (advance and stamp a
  local event), `observe(remote)` (advance the counter to `max(counter, remote)`), and a `value` accessor.
- **FR-012**: The kernel MUST provide `compareLamport(a, b)` — a total order over `LamportTimestamp` values:
  higher `lamport` wins, ties broken by `clientId`, returning `0` only for identical `(lamport, clientId)`.
- **FR-013**: The kernel MUST provide `resolveLww(writes)` that folds a set of `{ value, ts }` writes to the
  single winning value via `compareLamport`, returning `undefined` for an empty set, **deterministically and
  independently of the order the writes appear in** (the scalar CRDT convergence property).
- **FR-014**: The kernel MUST provide `envelope(data, meta?)` returning `{ data, meta }` and
  `errorEnvelope(code, message, details?, meta?)` returning `{ error: { code, message[, details] }, meta }`,
  with `meta` defaulting to `{}` and `details` omitted when not supplied — the uniform API response shape.
- **FR-015**: The package MUST be pure and dependency-free (no infrastructure, no database, no HTTP, no
  runtime dependencies), so every layer — domain packages, sync-server, clients — can import it freely; its
  public surface is re-exported from a single barrel (`src/index.ts`).

### Key Entities *(include if feature involves data)*

- **UuidV7Options**: `{ now?: number; random?: () => number }` — the injectable inputs to `uuidv7`.
- **ErrorCode**: the closed union of machine-readable error codes (`VALIDATION_FAILED`, `UNAUTHORIZED`,
  `FORBIDDEN`, `CONSENT_REQUIRED`, `NOT_FOUND`, `CONFLICT`, `INVALID_STATE_TRANSITION`, `RATE_LIMITED`,
  `QUOTA_EXCEEDED`, `PARSE_ERROR`, `INTERNAL`).
- **DomainError**: abstract base error with `code`, `httpStatus`, `details`, and concrete subclasses; the one
  taxonomy presentation maps to HTTP.
- **Result<T, E>**: `{ ok: true; value: T } | { ok: false; error: E }` — explicit success/failure for
  boundaries that prefer values over throwing.
- **Clock**: `{ now(): Date }` — the injectable time port, with `systemClock` and `fixedClock` adapters.
- **LamportTimestamp**: `{ lamport: number; clientId: string }` — the causal stamp that totally orders
  concurrent writes.
- **LwwWrite<T>**: `{ value: T; ts: LamportTimestamp }` — one candidate value in a last-write-wins set.
- **DataEnvelope<T> / ErrorEnvelope / ErrorBody / Meta**: the `{ data, meta }` and
  `{ error: { code, message, details? }, meta }` wire shapes for every API response.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: `resolveLww` returns the identical winner across **all 24 permutations** of a 4-write set with
  a Lamport tiebreak — convergence is provably order-independent (the named invariant, 24/24 green).
- **SC-002**: 100% of the kernel's documented `code`→`httpStatus` pairs are asserted in the error taxonomy
  test; 0 concrete `DomainError` subclasses map to an undocumented status.
- **SC-003**: 5000 unseeded `uuidv7()` generations produce 5000 distinct ids (no observed collision), and
  ids minted at increasing timestamps sort in mint order 100% of the time.
- **SC-004**: `isUuid` returns `false` for every non-string and malformed-string input tested, and never
  throws.
- **SC-005**: The package has zero runtime dependencies and is imported by every NovaFlow domain package and
  the sync-server (13 consumers in the workspace) without pulling in any infrastructure.
- **SC-006**: The full quality gate (`pnpm turbo run typecheck lint build` + Vitest `unit`/`integration`/
  `invariants`) is green for the package, including its named convergence invariant.

## Assumptions

- The kernel is **pure and infrastructure-free** by design: it never imports a database driver, HTTP
  framework, or any runtime dependency. Anything stateful or I/O-bound belongs in a higher layer that depends
  on the kernel, not in the kernel.
- `uuidv7` is a **dependency-free, hand-rolled** UUIDv7 (no external uuid library) so time and randomness can
  be injected; it is not a cryptographically hardened generator — high-entropy / collision-critical uses are
  expected to seed `random` appropriately, and the 5000-generation uniqueness test is the practical bar.
- The **server-seq tiebreak** that the constitution mentions for the LWW register (Principle IV) is applied
  at the storage layer in `@novaflow/crdt`, **not** here — this package owns only the pure, order-independent
  `lamport`-then-`clientId` resolution that the CRDT scalar registers build on.
- The `code`→`httpStatus` **mapping is applied** by the API platform's HTTP error filter (a later feature);
  this package only *defines* the codes, statuses, and `isDomainError` guard — it frames no HTTP itself.
- The `{ data, meta }` / `{ error, meta }` **envelope builders** are consumed by the route/transport layers;
  this package supplies the shape and builders, not the routes.
- Named safety invariant guarding this feature: **CONVERGENCE — `resolveLww` is order-independent** across
  all 24 permutations of a write set, proven by `packages/shared-kernel/src/lww.invariant.test.ts`
  (constitution Principle IV; the scalar CRDT property `@novaflow/crdt`/`006` builds on). The remaining
  primitives (ids, errors, result, clock, lamport) are covered by their colocated `*.unit.test.ts` suites
  run under the Vitest `unit` project gate.
