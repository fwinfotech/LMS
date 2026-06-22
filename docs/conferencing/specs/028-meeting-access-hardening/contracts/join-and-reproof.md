# Extended 002 join + 003 reconnect (passcode, binding, re-proof)

028 does not add new join/reconnect endpoints — it EXTENDS the existing `@Public` 002 join controller and the 003 lobby reconnect with DB-authoritative gates. The token gained OPTIONAL additive hint claims (`bnd` = boundInviteeId, `pcr` = passcode-required) in `token.service.ts`, but the DB columns are authoritative; the claims are hints the client may use to prompt.

---

## POST `/join/participant` — participant join (EXTENDED, US1/US2)

- **Auth:** `@Public`. **Code:** `201`.
- **Request (`ParticipantJoinRequestDto`):**
  | field | type | rules |
  | --- | --- | --- |
  | `token` | string | required, length 1–4096; the participant join token |
  | `displayName` | string | required, length 1–80; the ONLY claimed field (Article III) |
  | `passcode` | string | **028 — optional**, length 1–256; required when the link is passcode-gated (US1) |
- **028 gates (in order):**
  1. **Passcode (FR-002):** `JoinLinksService.verify(..., { passcode })` reads the link's authoritative `passcodeHash`; a wrong/missing passcode on a gated link → **403 PASSCODE_INVALID** (recorded `meeting_access.passcode_refused`). A passcode-less link (null hash) is unaffected.
  2. **Binding (FR-003):** after the guest identity is resolved, `enforceBinding(linkId, "guest:<id>")` runs a compare-and-set. The FIRST redeemer consumes the binding (recorded `meeting_access.binding_consumed`); the SAME identity is idempotent; a SECOND distinct identity → **403 LINK_BINDING_VIOLATION** (recorded `meeting_access.binding_violation`). An unbound link is a no-op (FR-009).
- **Response (`ParticipantJoinResponseDto`):** `{ guest, guestToken, meeting }` (unchanged 002 shape).

## POST `/join/host` — host join (EXTENDED, US1/US2)

- **Auth:** `@Public`. **Code:** `200`.
- **Request (`HostJoinRequestDto`):** `{ token (1–4096), passcode? (028 — optional, 1–256) }`.
- Same passcode + binding gates as participant join; a bound HOST link keys the binding on the resolved host identity (`acct:<id>`).
- **Errors:** `403 PASSCODE_INVALID`, `403 LINK_BINDING_VIOLATION`, plus the unchanged 002 errors (`JOIN_LINK_INVALID`, `JOIN_LINK_REVOKED`, `LINK_SCOPE_MISMATCH`, the `MEETING_NOT_STARTED/ENDED/CANCELLED` window states).

---

## POST `/lobby/arrivals` — begin / resume waiting (EXTENDED reconnect, US3)

- **Auth:** `@Public`. **Code:** `201`.
- **Request (`BeginArrivalDto`):**
  | field | type | rules |
  | --- | --- | --- |
  | `sessionToken` | string | required; `guest_session` / `meeting_host` JWT |
  | `reasonForVisit` | string | optional, max 500; never blocks |
  | `reproof` | string | **028 — optional**, max 256; the re-proof presented on reconnect (typically the per-meeting passcode); ignored when no re-proof is required |
- **028 re-proof gate (FR-004, on the RECONNECT/readmission fast-path only):** runs AFTER the unchanged room-lock check. When the originating reproof-required link governs the reconnecting identity and `MEETING_REPROOF_ENABLED` is on:
  - a prior successful re-proof (the `ProcessedReproof` ledger) is honored WITHOUT a fresh proof (exactly-once, idempotent);
  - otherwise the supplied `reproof` MUST verify (`JoinProofPort`); a missing/invalid proof → **403 REPROOF_REQUIRED** (recorded `meeting_access.reproof_refused`);
  - a success appends one `ProcessedReproof` row and records `meeting_access.reproof_succeeded`.
- **No bypass (SC-002):** a LOCKED room → **409 ROOM_LOCKED** regardless of a valid proof (the lock check precedes re-proof). A legacy reconnect (no reproof-required link / kill-switch off) is a no-op (FR-009).
- **Response (`ArrivalSelfResponseDto`):** the unchanged 003 self-state (`{ arrival: { …, state, readmission } }`).
