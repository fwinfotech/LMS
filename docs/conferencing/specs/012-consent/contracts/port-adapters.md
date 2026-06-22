# Contract — Port adapters (the consent-gate seam replacements)

This is the **build-order obligation** (US5/FR-018..FR-021): 012 owns consent and supplies
the **real verdicts** behind the gate seams 008/010/011 left, plus an **additive** join-gate
seam on 004. Each replacement is a **drop-in** — the interface is consumed **UNCHANGED**, the
consuming feature's model is **not reshaped**, the **no-required-consent path still returns
the safe default**, and **ambiguity ⇒ BLOCKED + logged** (default-deny). The single binding
change per consumer is the **`FILE_LINK_PORT`/011 precedent**: import `ConsentModule`, change
the provider's `useClass` to `useExisting` the 012 adapter, leave the interface + the
consumer's service code untouched (Article XI).

All four adapters compute their verdict from the **single `ConsentEvaluator`** (data-model §8
/ research R2/R10) over the same version-pinned `ConsentRecord` rows — one source of truth.

---

## 1. Recording gate (feature 008) — `CONSENT_GATE_PORT`

**Interface (UNCHANGED)** — `apps/api/src/recording/consent-gate.port.ts`:

```ts
evaluateForStart({ meetingId, hostIdentity, consentNoticeKey? })
  → { outcome: 'ALLOWED' | 'BLOCKED' | 'HOLD', consentNoticeKey: string | null }
```

**Today**: `AllowAfterNoticeConsentGateAdapter` → always `ALLOWED` + echoes the niche notice
key. **012 real adapter**: `RecordingConsentGateAdapter` → resolves the meeting's required
recording-consent policy (the template's `consentNoticeKey` → the org `ConsentPolicy.key`),
evaluates whether the **participants to whom it applies** have an outstanding acceptance of
its **latest effective version**:
- every applicable participant accepted ⇒ `ALLOWED` (+ the notice key),
- otherwise ⇒ `BLOCKED` (no capture; recording-start raises the existing `403
  CONSENT_NOT_SATISFIED` and records `recording.consent_decision(BLOCKED)` +
  `recording.start_denied` — **008's own events, unchanged**),
- ambiguous/unknown ⇒ `BLOCKED`.
The **no-policy path** returns `ALLOWED` (the safe default holds). **008's invariants hold**:
the recording indicator + consent-prompt flow still surface; a record-by-default template does
not make recording silent.

**Binding repoint** (`recording.module.ts`): `{ provide: CONSENT_GATE_PORT, useExisting:
RecordingConsentGateAdapter }` (import `ConsentModule`). `recording.service.ts` is
**unchanged** — it already injects `CONSENT_GATE_PORT` and honors the verdict verbatim.

**Drop-in test** (`recording-consent-gate.port.spec.ts`): required-and-unaccepted → BLOCKED;
accepted → ALLOWED; no-policy → ALLOWED; interface shape unchanged.

---

## 2. File gate (feature 010) — `CONSENT_GATE_PORT`

**Interface (UNCHANGED)** — `apps/api/src/files/consent-gate.port.ts`:

```ts
evaluateForFileExchange({ meetingId, fileId })
  → { outcome: 'ALLOWED' | 'BLOCKED' }
```

**Today**: `PermissiveConsentGateAdapter` → always `ALLOWED`. **012 real adapter**:
`FileConsentGateAdapter` → `BLOCKED` when the meeting's required file-consent policy's latest
effective version is unaccepted by the applicable subject; else `ALLOWED`. 010 records the
verdict in **`File.consentGateOutcome`** (the field already exists — unchanged) and honors a
`BLOCKED` at upload-authorize. The **no-policy path** returns `ALLOWED`. The file model is
**not reshaped**.

**Binding repoint** (`files.module.ts`): `{ provide: CONSENT_GATE_PORT, useExisting:
FileConsentGateAdapter }` (import `ConsentModule`). `files.service.ts` is **unchanged**.

**Drop-in test** (`file-consent-gate.port.spec.ts`): consent-gated + unaccepted → BLOCKED (+
`File.consentGateOutcome = 'BLOCKED'`); accepted → ALLOWED; no-policy → ALLOWED.

---

## 3. Template CONSENT-step gate (feature 011) — `TEMPLATE_CONSENT_GATE_PORT`

**Interface (UNCHANGED)** — `apps/api/src/templates/consent-gate.port.ts`:

```ts
evaluateForRequiredStep({ meetingId, stepType })
  → { outcome: 'ALLOWED' | 'BLOCKED', source: string }
```

**Today**: `AllowAfterNoticeTemplateConsentGateAdapter` → always `ALLOWED`. **012 real
adapter**: `TemplateConsentGateAdapter` → `ALLOWED` **only** when the meeting's required
CONSENT policy's latest effective version has an outstanding acceptance by the applicable
subject; `BLOCKED` otherwise. `source` is a PII-free label (e.g.
`'CONSENT_ACCEPTED:v2'` / `'CONSENT_REQUIRED'`) recorded as the step's `satisfactionSource`.
This feeds **011's existing** `RequiredStepsService.evaluateVerdict` (the `CONSENT` branch
already calls `consentGate.evaluateForRequiredStep`) → the `MeetingRequiredStep` state + the
`template.required_step_satisfied` / `template.required_step_blocked` events — **011's own
flow, unchanged**. The **no-CONSENT-step / no-policy path** returns `ALLOWED`.

**Binding repoint** (`templates.module.ts`): `{ provide: TEMPLATE_CONSENT_GATE_PORT,
useExisting: TemplateConsentGateAdapter }` — but note the cycle guard below.

> **Cycle note.** `TemplatesModule` provides `RequiredStepsService`, which injects
> `TEMPLATE_CONSENT_GATE_PORT`. The real adapter lives in `ConsentModule`. To avoid a
> `ConsentModule ↔ TemplatesModule` cycle, the **adapter is provided by `ConsentModule` and
> `TemplatesModule` imports `ConsentModule`** to repoint the binding (the consuming-imports-
> owner direction — `ConsentModule` does NOT import `TemplatesModule` for this port; the
> adapter reads consent state via the raw `PrismaClient`). The recording feature's existing
> `TemplateRequiredStepGateAdapter` continues to delegate to `RequiredStepsService` unchanged.
> (If a circular edge is unavoidable because `ConsentModule` also needs `RequiredStepsService`
> for the recording-stop notification path, use `forwardRef` — the 004↔008 precedent.)

**Drop-in test** (`template-consent-gate.port.spec.ts`): CONSENT step + unaccepted → BLOCKED
(satisfy refused `403 REQUIRED_STEP_BYPASS_DENIED`, recorded `template.required_step_blocked`);
accepted → ALLOWED (step SATISFIED); no-policy → ALLOWED.

---

## 4. Join gate (feature 004) — `JOIN_CONSENT_GATE_PORT` (ADDITIVE)

004 has **no** consent seam (built before 012). This feature **adds one** — the smallest
additive change that makes the join gate server-authoritative (research R3), mirroring how
008 added `REQUIRED_STEP_GATE_PORT` to recording.

**New interface** — `apps/api/src/media/join-consent-gate.port.ts`:

```ts
export interface JoinConsentGateDecision {
  readonly outcome: 'ALLOWED' | 'BLOCKED';
  readonly requiredPolicyVersionIds: string[]; // the versions still unaccepted (for the client prompt)
}
export interface JoinConsentGatePort {
  evaluateForJoin(input: {
    meetingId: string;
    occurrenceId: string | null;
    resolvedIdentityKey: string;  // 'acct:<id>' | 'guest:<id>' — matches ConsentRecord.subjectKey
    isHostToken: boolean;
  }): Promise<JoinConsentGateDecision>;
}
export const JOIN_CONSENT_GATE_PORT = Symbol('JOIN_CONSENT_GATE_PORT');

/** Safe default: ALLOWED (the join is not consent-gated before 012 binds). */
@Injectable()
export class AllowAllJoinConsentGateAdapter implements JoinConsentGatePort { /* → ALLOWED, [] */ }
```

**012 real adapter**: `JoinConsentGateAdapter` → `ALLOWED` when no required policy applies or
the subject (`resolvedIdentityKey`) has accepted every required latest-effective version; else
`BLOCKED` with the unaccepted version ids. The host token path (`isHostToken: true`) is
`ALLOWED` unless a policy explicitly scopes to the host role.

**Consumer change** (`media.service.ts`, additive — the ONLY change to 004): inject
`JOIN_CONSENT_GATE_PORT`; in `mintToken`, **after** the existing `requireAdmitted`, call
`evaluateForJoin(...)`; on `BLOCKED` raise `403 CONSENT_REQUIRED` (record
`consent.join_denied`) before any credential is minted. The `mintToken` response shape + the
media model are unchanged.

**Binding repoint** (`media.module.ts`): default `{ provide: JOIN_CONSENT_GATE_PORT, useClass:
AllowAllJoinConsentGateAdapter }`, repointed to `useExisting: JoinConsentGateAdapter` (import
`ConsentModule`). `MediaModule` already imports `TemplatesModule`/`RecordingModule`; adding
`ConsentModule` is acyclic (`ConsentModule` does not import `MediaModule`).

**Tests**: required-consent meeting → unaccepted identity denied a credential `403
CONSENT_REQUIRED` (SC-001); accept → `ALLOWED`, credential minted; decline → still BLOCKED
(held); no-policy → `ALLOWED` (not gated). Plus the safe-default adapter test (always ALLOWED)
so the no-op path is proven independent of 012.

---

## Summary — bindings repointed

| Port (symbol) | Module edited | From (safe default) | To (012 adapter) | Consumer service |
|---|---|---|---|---|
| `CONSENT_GATE_PORT` (recording) | `recording.module.ts` | `AllowAfterNoticeConsentGateAdapter` | `RecordingConsentGateAdapter` | `recording.service.ts` UNCHANGED |
| `CONSENT_GATE_PORT` (files) | `files.module.ts` | `PermissiveConsentGateAdapter` | `FileConsentGateAdapter` | `files.service.ts` UNCHANGED |
| `TEMPLATE_CONSENT_GATE_PORT` | `templates.module.ts` | `AllowAfterNoticeTemplateConsentGateAdapter` | `TemplateConsentGateAdapter` | `required-steps.service.ts` UNCHANGED |
| `JOIN_CONSENT_GATE_PORT` (NEW) | `media.module.ts` | `AllowAllJoinConsentGateAdapter` (new no-op) | `JoinConsentGateAdapter` | `media.service.ts` +1 inject +1 call |

The three existing safe-default adapters are **retained** in their modules as the documented
no-required-consent fallbacks (the 011 precedent of keeping `HostOnlySharePolicyAdapter` etc.).
