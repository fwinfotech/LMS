# Contract: Organization meeting defaults (US1; FR-001…FR-006)

Conventions: [README.md](./README.md). The org-wide default meeting settings a new
meeting **inherits** when no template (011) or per-meeting (002) value overrides
them — the **bottom** of the precedence chain **per-meeting > template > org
default**. Owned by 014; read by 011's `MeetingTemplateResolver` via the
`OrgDefaultsPort` seam. Changes are **audited** and **not retroactive** (existing
meetings keep their resolved snapshot).

---

## GET /orgs/:orgId/admin/meeting-defaults

Permission `org:settings:read` (Owner, Admin, Host, Assistant, Auditor). Returns
the org's defaults — the saved row, or the **safe env-backed baseline** when none
has been saved yet (pre-filled so the surface is never empty).

**200**
```json
{
  "admissionPolicy": "WAITING_ROOM",
  "recordingDefault": false,
  "layoutMode": "DEFAULT",
  "chatEnabled": true,
  "screenSharePolicy": "HOST_ONLY",
  "reminderOffsetsMinutes": [1440, 10],
  "source": "DEFAULT",
  "updatedByAccountId": null,
  "updatedAt": null
}
```
- `source` ∈ `DEFAULT` (env baseline, no row yet) | `ORG` (a saved row).
- Vertical-aware **presentation** is a frontend concern (panels/labels/recommended
  values adapt to the org's active vertical); the stored model is shared (FR-005).
- Tenant-scoped (read through the tenant client).

**Errors**: `403 PERMISSION_DENIED` (recorded `access.denied`), `404 NOT_FOUND`
(foreign org).

---

## PUT /orgs/:orgId/admin/meeting-defaults

Permission `org:settings:update` (Owner/Admin; **mutating + privileged →
MFA-gated**). Upserts the org defaults (creates the row on first save; last
**validated** write wins, FR-031). Idempotent for an unchanged body.

**Request body** (all fields required; whitelist-validated)
```json
{
  "admissionPolicy": "OPEN",
  "recordingDefault": false,
  "layoutMode": "SPEAKER",
  "chatEnabled": true,
  "screenSharePolicy": "HOST_ONLY",
  "reminderOffsetsMinutes": [1440, 10]
}
```
- `admissionPolicy` ∈ {`WAITING_ROOM`,`OPEN`}; `screenSharePolicy` ∈
  {`HOST_ONLY`,`EVERYONE`}; `layoutMode` a known mode; `reminderOffsetsMinutes`
  positive ints (bounded count).
- **Security by default** (FR-004): setting a **less-safe** value (e.g.
  `admissionPolicy: "OPEN"`, `recordingDefault: true`) is **allowed** but recorded
  as a deliberate admin action — never silent.

**200** the saved defaults (same shape as GET, `source: "ORG"`).

**Audit** (FR-028): `admin.org_defaults.updated` with `oldValue`/`newValue` (only
the changed fields), `targetType: "OrgMeetingDefaults"`, `targetId: <orgId>`,
actor, correlation id — emitted **in the same transaction** as the upsert.

**Precedence proof** (SC-001): after a PUT, a new meeting created with **no**
template and **no** per-meeting override resolves these values (the `OrgDefaultsPort`
feeds 011's resolver); a template default overrides them; a per-meeting DTO value
overrides both. Already-created meetings are **unchanged** (FR-006).

**Errors**: `400 VALIDATION_FAILED` (bad enum/array), `403 PERMISSION_DENIED`
(non-Owner/Admin — incl. **Auditor**, recorded), `403 MFA_ENROLLMENT_REQUIRED`
(Owner/Admin without MFA), `404 NOT_FOUND` (foreign org).
