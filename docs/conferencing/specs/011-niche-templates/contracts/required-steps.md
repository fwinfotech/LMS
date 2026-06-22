# Contract — Required-Step Gate, Satisfy & Bypass

How a template's required steps are **hard-enforced** at their dependent lifecycle
points (US2/FR-014..FR-019). A required step **blocks** its dependent action until
**satisfied**; a **bypass is refused and recorded**; satisfaction is **idempotent**
and **audited**; enforcement holds **regardless of the consent/attendance backend**
(the seam's safe default still gates + records — SC-010).

**Surface**: `/session/:meetingId/required-steps` · PUBLIC with the 002
`meeting_host`/`guest_session` token verified **in-handler** (raw client, scoped by
the token's `org` claim — the 004/006/008/010 split). The **gate** itself is
applied **inside the consuming services** (recording-start, admit/lifecycle) by
reading the `MeetingRequiredStep` rows — it is not a separate HTTP call.

---

## 1. The gate (enforced inside the dependent action)

Each dependent lifecycle point checks the relevant `MeetingRequiredStep`
**before** proceeding:

| Required step | Gated action(s) | Owner of the gated action | Verdict if PENDING |
|---|---|---|---|
| `CONSENT` | **start recording** (008), and file-exchange (010) per posture | 008 / 010 | **409 `REQUIRED_STEP_NOT_SATISFIED`** — start refused (+ `recording.start_denied` already; + `template.required_step_blocked`) |
| `INTAKE` | the meeting's gated lifecycle point (e.g. admit-to-room / start) | 003 / 002 | **409 `REQUIRED_STEP_NOT_SATISFIED`** — the gated point cannot be passed |
| `IDENTITY_CHECK` | the gated lifecycle point the template prescribes | 003 / 002 | **409 `REQUIRED_STEP_NOT_SATISFIED`** |
| `ATTENDANCE` | close/certify the session (per template) | 002 | **409 `REQUIRED_STEP_NOT_SATISFIED`** |
| `CERTIFICATE` | close/complete the session (per template, education) | 002 | **409 `REQUIRED_STEP_NOT_SATISFIED`** |

**Integration with the four ports**: for `CONSENT` gating **recording start**, the
gate composes the existing **`ConsentGatePort`** (008's `AllowAfterNoticeConsentGateAdapter`
safe default) — the consent step is **SATISFIED** when the gate returns ALLOWED
(after surfacing the niche consent notice from the template's
`recording.consentNoticeKey`); a BLOCKED verdict keeps it PENDING and refuses the
start. 008's existing indicator + consent flow invariants are **unchanged** (even a
record-by-default template surfaces the indicator + consent — FR-012).

> **Build-order note**: the gate **owns** the enforcement (the row + the block +
> the record); the **verdict source** is the seam's safe default now (consent gate
> ALLOWED-after-notice; attendance/certificate/identity = recorded-and-gated). When
> 012/013 bind, the **real** verdict flows in **without reshaping** this contract
> (FR-019/SC-010).

---

## 2. `POST /session/:meetingId/required-steps/:stepType/satisfy`

Mark a required step satisfied (host/staff via the in-handler token). For steps
backed by a seam, this triggers the seam evaluation and records its verdict;
for the safe default it records `'RECORDED'`/`'ALLOWED'`.

**Path**: `:stepType` ∈ `INTAKE | CONSENT | IDENTITY_CHECK | ATTENDANCE |
CERTIFICATE`.

**Request** (optional context; never private content):
```jsonc
{ "correlationId": "…" }        // server stamps if absent (Article XIII)
```

**200**:
```jsonc
{
  "meetingId": "uuid",
  "stepType": "CONSENT",
  "status": "SATISFIED",
  "satisfiedAt": "2026-06-20T09:01:00Z",
  "satisfactionSource": "ALLOWED"
}
```
Emits **`template.required_step_satisfied`** (`{ stepType, satisfactionSource }`)
**once** on the PENDING→SATISFIED transition.

**Idempotency (FR-018)**: satisfying an already-SATISFIED step is a **no-op** —
returns the same `200` SATISFIED body, **no** second audit event, the gate stays
open.

**Errors**:
- **404 `TEMPLATE_NOT_FOUND`** — no such required step on this meeting (the meeting
  was not created from a template, or that step is not required).
- **403 `PERMISSION_DENIED`** — the token is not host/staff-authorized for this
  action (default-deny).
- **403 `REQUIRED_STEP_BYPASS_DENIED`** — an attempt to mark satisfied **without**
  the backing verdict where the seam returns BLOCKED (a forced skip is refused) —
  emits `template.required_step_blocked` (`{ stepType, attemptedAction: 'satisfy',
  reason }`). There is **no silent skip** (C3/FR-016).

---

## 3. `GET /session/:meetingId/required-steps`

List the meeting's required-step states (for the host UI's checklist).

**200**:
```jsonc
{
  "meetingId": "uuid",
  "steps": [
    { "stepType": "INTAKE",  "status": "SATISFIED", "satisfiedAt": "…" },
    { "stepType": "CONSENT", "status": "PENDING",   "satisfiedAt": null }
  ]
}
```

A self-read of the checklist is **not** an audit action (the 004/006/008/010
self-read convention).

---

## 4. Blocked-bypass recording (the negative path — US2-AS4/SC-004)

Whenever a gated action is attempted while its step is PENDING (e.g. start
recording before consent), the consuming service:

1. refuses with **409 `REQUIRED_STEP_NOT_SATISFIED`** (the dependent action is
   blocked), and
2. emits **`template.required_step_blocked`** (`{ stepType, attemptedAction,
   reason }`) through the unchanged 009 recorder (hash-chained).

A deliberate, role-permitted **override** is **not offered** at MVP/V1; were it
ever added it would be an **explicit, recorded** act (`template.required_step_blocked`
is the refusal record; an override would be its own audited action) — never a silent
default (Article I / C3).

---

## 5. Audit linkage (data-model.md §5)

| Event | When |
|---|---|
| `template.required_step_satisfied` | a step flips PENDING→SATISFIED (once, idempotent) |
| `template.required_step_blocked` | a gated action or a forced-skip is refused |

Both target the `Meeting`, carry the `stepType` (a fact, not content), and ride the
**unchanged** `AuditPort` (the live hash-chained 009 store).
