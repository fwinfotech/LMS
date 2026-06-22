# Contract — The Four Real Port Adapters (drop-in replacements)

This feature **owns templates** and supplies the **real adapters** that replace the
four safe-default bindings features 002/005/006/008 left (C5/US4/FR-009..FR-013).
Each is a **DI binding** (not HTTP). The obligation is absolute: **the interface is
consumed unchanged, the consuming feature's model is not reshaped, and the
no-template path still returns the safe default.** These are the contracts the
drop-in tests assert (the 006 `chat-file-link-port.spec.ts` shape).

All four bindings are **repointed** by the consuming module importing
`TemplatesModule` and changing `useClass` from the safe-default adapter to the
templates-owned adapter — the established `FILE_LINK_PORT` precedent
(`ChatModule` already repoints to the files-owned `FilesFileLinkAdapter`).

---

## A. `MeetingTemplatePort` (002) — `MEETING_TEMPLATE_PORT`

**Interface (UNCHANGED — `apps/api/src/meetings/meeting-template.port.ts`)**:
```ts
resolve(organizationId: string, templateId: string | null): Promise<ResolvedTemplateConfig>
// ResolvedTemplateConfig = { admissionPolicy, recordingDefault, layoutMode,
//                            reminderOffsetsMinutes, requiredSteps }
```

**Real adapter** (`MeetingTemplateResolver`, in `TemplatesModule`):

- `templateId === null` ⇒ return `PLAIN_ORG_DEFAULTS` **verbatim** (the no-template
  path — SC-005).
- otherwise load the **ACTIVE** `MeetingTemplate` of `organizationId` with that id:
  - **not found / different org / ARCHIVED** ⇒ the caller (002) treats this as a
    selection failure → **404 `TEMPLATE_NOT_FOUND`** (the resolver throws
    `AppException` or returns a not-found sentinel the caller maps; FR-007).
  - found ⇒ return a **structural superset** of `ResolvedTemplateConfig`: the 5
    interface fields (`admissionPolicy`, `recordingDefault`, `layoutMode`,
    `reminderOffsetsMinutes`, `requiredSteps`) **plus** the `share` / `chat` /
    `recording` / `filePermissionDefault` slices. 002 reads only the 5 fields and
    **spreads the whole object** into `appliedTemplateConfig` (verified in
    `meetings.service.ts`) — so the extra slices land in the **snapshot** without
    the interface or 002's code changing (research R2).

**Drop-in assertions (SC-005)**: template path → the snapshot reflects the
template's admission policy / recording default / layout / reminder offsets /
required steps (not plain defaults); no-template path → `PLAIN_ORG_DEFAULTS`;
interface signature unchanged; 002's `Meeting` model unchanged.

---

## B. `TemplateSharePolicyPort` (005) — `TEMPLATE_SHARE_POLICY_PORT`

**Interface (UNCHANGED — `apps/api/src/media/template-share-policy.port.ts`)**:
```ts
defaultPolicyFor(meetingId: string): Promise<TemplateSharePolicy>
// TemplateSharePolicy = { permissionMode: ScreenSharePermissionMode, preGrants?: readonly string[] }
```

**Real adapter** (`TemplateBackedSharePolicyAdapter`, in `TemplatesModule`):

- read `Meeting.appliedTemplateConfig` for `meetingId` (raw client, scoped by the
  meeting row's own org), validate with the shared Zod schema at the boundary.
- **snapshot present with a `share` slice** ⇒ return
  `{ permissionMode: config.share.permissionMode, preGrants: config.share.preGrants }`.
- **snapshot absent / no `share` slice / legacy** ⇒ return the **safe default**
  `{ permissionMode: 'HOST_ONLY' }` (the no-template path — SC-006).

**Host-override invariant (unchanged — 005)**: the adapter only supplies the
**default** that seeds the initial `ScreenShareState.permissionMode` + any
pre-grants (verified in `screen-share.service.ts`). A host's later explicit change
**overwrites** the column and is **recorded** by 005 — this feature does not touch
that path.

**Drop-in assertions (SC-006)**: template path → the template's share posture (mode
+ pre-grants); no-template path → `HOST_ONLY`; a host override still wins + is
recorded; interface unchanged.

---

## C. `TemplateChatPolicyPort` (006) — `TEMPLATE_CHAT_POLICY_PORT`

**Interface (UNCHANGED — `apps/api/src/chat/template-chat-policy.port.ts`)**:
```ts
defaultPolicyFor(meetingId: string): Promise<TemplateChatPolicy>
// TemplateChatPolicy = { announceMode: ChatAnnounceMode,
//                        cannedMessages: readonly CannedMessage[],
//                        compliancePrompts: readonly CompliancePrompt[] }
// CannedMessage/CompliancePrompt = { id, label, body, scope: 'ROOM'|'ANNOUNCEMENT' }
```

**Real adapter** (`TemplateBackedChatPolicyAdapter`, in `TemplatesModule`):

- read `Meeting.appliedTemplateConfig` for `meetingId`, validate with Zod.
- **snapshot present with a `chat` slice** ⇒ map the config's i18n-key-based
  `cannedMessages`/`compliancePrompts` into the port's `{ id, label, body, scope }`
  shape, where `label`/`body` carry the **i18n keys** (`labelKey`/`bodyKey`) — the
  surface resolves them per locale (FR-022). `announceMode` ← `config.chat.announceMode`.
- **snapshot absent / no `chat` slice** ⇒ the **safe default** `{ announceMode:
  'HOST_ONLY', cannedMessages: [], compliancePrompts: [] }` (SC-007).

**Consent ownership (unchanged — 006/012)**: chat **surfaces and records** the
compliance prompt; **012 owns acceptance/versioning/gating**. This adapter only
supplies the prompt set; it captures no consent.

**Drop-in assertions (SC-007)**: template path → the template's announce default +
**non-empty** canned/compliance sets; no-template path → empty/host-only; interface
unchanged; consent acceptance still owned by 012.

---

## D. `RecordingTemplatePolicyPort` (008) — `RECORDING_TEMPLATE_POLICY_PORT`

**Interface (UNCHANGED — `apps/api/src/recording/recording-template-policy.port.ts`)**:
```ts
policyFor(meetingId: string): Promise<RecordingTemplatePolicy>
// RecordingTemplatePolicy = { recordByDefault, playbackAudience, retentionDefaultDays,
//                             consentNoticeKey, vertical }
```

**Real adapter** (`TemplateBackedRecordingPolicyAdapter`, in `TemplatesModule`):

- read `Meeting.appliedTemplateConfig` for `meetingId`, validate with Zod.
- **snapshot present with a `recording` slice** ⇒ return
  `{ recordByDefault, playbackAudience, retentionDefaultDays, consentNoticeKey }`
  from `config.recording`, plus `vertical` from the snapshot's vertical (for 008's
  per-vertical retention default).
- **snapshot absent / no `recording` slice** ⇒ the **safe default**
  `{ recordByDefault: false, playbackAudience: ['HOST','ADMIN'], retentionDefaultDays:
  null, consentNoticeKey: 'session.recording.consent.generic', vertical: null }`
  (SC-008).

**Model-not-reshaped invariant (FR-012)**: the recording/consent/access/retention
model is **unchanged** — the niche delta is **relabel = i18n only** (the
`consentNoticeKey`). Even when `recordByDefault === true`, 008's **indicator +
consent flow still surface** (this adapter supplies a default, never a silent
record — FR-012/SC-008).

**Drop-in assertions (SC-008)**: template path → the template's record-by-default /
playback audience / retention default / niche `consentNoticeKey`; no-template path →
the generic safe default; record-by-default-ON still surfaces the indicator +
consent; 008's model unchanged; interface unchanged.

---

## Cross-cutting guarantees for all four (FR-013)

- **Interface frozen** (Article XI): no signature change to any of the four ports;
  only the `useClass` binding in each consuming module is repointed.
- **Model frozen**: no column added/changed on `Meeting` / `ScreenShareState` /
  `ChatPolicy` / `Recording*` by this feature.
- **No-template path safe** (SC-005..SC-008): every adapter returns the original
  safe default when there is no snapshot/slice — a no-template meeting behaves
  exactly as before.
- **Snapshot-sourced** (R2/C8): the three meeting-keyed adapters read the
  **snapshot**, so a later template edit cannot retroactively change a meeting's
  resolved share/chat/recording defaults (snapshot immutability — SC-002).
- **Own invariants intact**: default-deny share (005), chat permissioning + consent
  ownership (006/012), recording indicator/consent flow (008) all hold unchanged.
