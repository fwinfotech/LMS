# Contract: Notification Templates

Org-configurable notification templates per `(kind, reminder state, locale)`. Owner/Admin
author/edit (`notification:manage`, MFA-gated); Owner/Admin/Auditor read (`notification:read`).
A safe **built-in default** (en+hi) exists in code for every kind/state — these endpoints manage
the org's **overrides**. Tenant-isolated (FR-017). Mirrors the retention/templates admin
conventions (`@OrgScoped()`, `@RequirePermission(...)`, `:orgId` path param).

Base path: `/orgs/{orgId}/notifications/templates`

---

## GET `/orgs/{orgId}/notifications/templates`

List the org's authored template overrides + which built-in defaults apply where no override
exists. `notification:read`.

**Query (optional)**: `kind` (NotificationKind), `locale` (`en`|`hi`).

**200 `NotificationTemplateListDto`**
```jsonc
{
  "items": [
    {
      "kind": "MEETING_REMINDER",
      "state": "STARTING_SOON",
      "locale": "en",
      "subject": "Your session \"{{meetingTitle}}\" is coming up",
      "body": "Hi {{participantName}}, your session starts at {{startTime}}. Please prepare your documents.",
      "source": "ORG",          // "ORG" (authored) | "DEFAULT" (built-in)
      "updatedAt": "2026-06-13T08:00:00.000Z"
    },
    {
      "kind": "MEETING_REMINDER",
      "state": "JOIN_NOW",
      "locale": "hi",
      "subject": "...built-in hindi default...",
      "body": "...",
      "source": "DEFAULT",
      "updatedAt": null
    }
    // ...one entry per (kind,state,locale); built-in where no org override
  ]
}
```

---

## GET `/orgs/{orgId}/notifications/templates/{kind}/{state}/{locale}`

Read one resolved template (org override if present, else the built-in default). `notification:read`.

**200 `NotificationTemplateDto`** — same item shape as above.
**404 `NOTIFICATION_NOT_FOUND`** — unknown kind/state/locale combination.

---

## PUT `/orgs/{orgId}/notifications/templates/{kind}/{state}/{locale}`

Upsert the org override for one `(kind, state, locale)`. `notification:manage` (mutating +
privileged → MFA-gated). Audited `notification.template_updated` IN THE SAME TRANSACTION.

**Path**: `kind` (NotificationKind), `state` (`STARTING_SOON`|`JOIN_NOW`|`DEFAULT`), `locale`
(`en`|`hi`).

**Body `UpdateNotificationTemplateDto`** (class-validator, global whitelist)
```jsonc
{
  "subject": "Your session \"{{meetingTitle}}\" is coming up",  // required, length-bounded
  "body": "Hi {{participantName}}, your session starts at {{startTime}}." // required, length-bounded
}
```

**200 `NotificationTemplateDto`** — the saved override (`source: "ORG"`).
**422 `NOTIFICATION_TEMPLATE_INVALID`** — invalid state-for-kind, invalid locale, or an unknown
placeholder token (the offending token in `details`); nothing saved.
**403 `PERMISSION_DENIED`** — non-Owner/Admin (recorded `access.denied`).
**403 `MFA_ENROLLMENT_REQUIRED`** — Owner/Admin without MFA enrolled.
**404 `NOTIFICATION_NOT_FOUND`** — foreign org (tenant isolation; indistinguishable from
nonexistent).

**Validation**:
- `state` must be valid for `kind` (`STARTING_SOON`/`JOIN_NOW` only for `MEETING_REMINDER`,
  else `DEFAULT`).
- `locale ∈ { en, hi }`.
- Every `{{placeholder}}` in subject/body must be in the bounded set
  (`participantName`, `meetingTitle`, `startTime`, `joinUrl`, `organizationName`, `newStartTime`,
  `hostName`, `certificateUrl`) — else 422 (deterministic + injection-safe).

---

## DELETE `/orgs/{orgId}/notifications/templates/{kind}/{state}/{locale}`

Remove the org override (revert to the built-in default). `notification:manage` (MFA-gated).
Audited `notification.template_updated` (newValue: reverted-to-default). Idempotent — deleting a
non-existent override is a 200 no-op (already on the default).

**200 `NotificationTemplateDto`** — the now-effective built-in default (`source: "DEFAULT"`).
**403 / 404** — as PUT.
