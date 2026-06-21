# Contract: The guardian-consent ceremony (start + complete)

The verifiable parental-consent ceremony for a declared minor, VERSION-PINNED to the policy's currently-effective version. The guardian is the acting party (distinct from the minor subject). Append-only + state-guarded once VERIFIED. A VERIFIED ceremony for `(org, subjectKey, policyVersionId)` is the ONLY thing that unblocks the minor's consent for that version.

---

## `POST /orgs/:orgId/consent-policies/:id/guardian-verifications` — start (PENDING)

Admin path (`@OrgScoped`, `@RequirePermission('consent:manage')`). Returns **201**. Version-pinned server-side to the policy's currently-effective version.

**Path params**: `orgId` (uuid), `id` (the `ConsentPolicy` id, uuid).

**Request body** (`StartGuardianVerificationDto`):
```jsonc
{
  "subjectType": "GUEST",                 // the MINOR subject: 'ACCOUNT' | 'GUEST'
  "subjectAccountId": "…",                // required when subjectType=ACCOUNT
  "subjectGuestId": "…",                  // required when subjectType=GUEST
  "guardianActorType": "SYSTEM",          // the guardian acting party: 'ACCOUNT' | 'GUEST' | 'SYSTEM'
  "guardianAccountId": "…",               // optional (when guardianActorType=ACCOUNT)
  "guardianGuestId": "…",                 // optional (when guardianActorType=GUEST)
  "guardianRelationship": "PARENT",       // optional PII-free label (e.g. PARENT | GUARDIAN)
  "method": "MANUAL_ATTESTATION",         // optional PII-free verification method/step label
  "correlationId": "c-…"                  // optional; falls back to x-correlation-id
}
```

**Response 201** (`GuardianVerificationDto`):
```jsonc
{
  "id": "…",
  "subjectKey": "guest:…",
  "policyId": "…",
  "policyVersionId": "…",                  // the effective version this ceremony pins to (server-resolved)
  "version": 2,
  "status": "PENDING",
  "guardianRelationship": "PARENT",
  "method": "MANUAL_ATTESTATION",
  "verifiedAt": null,
  "createdAt": "2026-06-21T10:30:00.000Z"
}
```

### Behavior
1. Resolve the subject discriminator → `subjectKey`. Missing id → **422** `VALIDATION_FAILED`.
2. Load the `ConsentPolicy` by `:id` (tenant-scoped). Unknown/foreign → **404** `CONSENT_POLICY_NOT_FOUND`.
3. Resolve the policy's `currentlyEffectiveVersion` (greatest version whose `effectiveFrom <= now`). None → **409** `CONSENT_VERSION_CONFLICT` (nothing to verify against).
4. INSERT a `PENDING` row pinned to that `policyVersionId`. A duplicate active ceremony for the same `(org, subject, version)` → **409** `GUARDIAN_VERIFICATION_CONFLICT` (the `@@unique` → `P2002`, caught).
5. Emit `consent.guardian_verification_started` (target `GuardianConsentVerification`; `newValue` = `subjectKey`/`policyId`/`version`/`relationship`).

---

## `POST /orgs/:orgId/guardian-verifications/:id/verify` — complete (VERIFIED | REJECTED)

Admin path (`@OrgScoped`, `@RequirePermission('consent:manage')`). Returns **200**. Idempotent.

**Path params**: `orgId` (uuid), `id` (the `GuardianConsentVerification` id, uuid).

**Request body** (`CompleteGuardianVerificationDto`):
```jsonc
{
  "status": "VERIFIED",                    // 'VERIFIED' | 'REJECTED' — the terminal outcome
  "method": "MANUAL_ATTESTATION",          // optional PII-free method label
  "correlationId": "c-…"                   // optional; falls back to x-correlation-id
}
```

**Response 200** (`GuardianVerificationDto`): the updated row; on `VERIFIED`, `status: "VERIFIED"` + `verifiedAt` set.

### Behavior
1. Load the verification by `:id` (tenant-scoped). Unknown/foreign → **404** `CONSENT_POLICY_NOT_FOUND` ("Guardian verification not found").
2. **Idempotent:** re-completing to the SAME status is a no-op — returns the current row (200).
3. **No revert:** if the row is already `VERIFIED` and the new status differs → **409** `GUARDIAN_VERIFICATION_CONFLICT` (the DB state-guard trigger is the hard backstop).
4. Transition `PENDING → VERIFIED` (sets `verifiedAt = now()`, terminal) or `PENDING → REJECTED` (stays blocked).
5. On `VERIFIED`: emit `consent.guardian_verified` (target `GuardianConsentVerification`; `newValue` = `subjectKey`/`policyId`/`version`/`method`). A `REJECTED` outcome emits no `guardian_verified`.

### Tamper-evidence (FR-005)
A VERIFIED row is append-only at the DB level: a direct SQL `UPDATE` moving `status` away from `VERIFIED`, clearing `verifiedAt`, or `DELETE`ing the row all `RAISE EXCEPTION` (the `guardian_verification_immutable()` trigger). A `PENDING` row may still legitimately advance to `VERIFIED`/`REJECTED`.

## Errors (both endpoints)

- **422** `VALIDATION_FAILED` — bad subject discriminator / out-of-enum status.
- **404** `CONSENT_POLICY_NOT_FOUND` — unknown/foreign policy or verification (tenant-indistinguishable).
- **409** `CONSENT_VERSION_CONFLICT` — no currently-effective version to verify against (start).
- **409** `GUARDIAN_VERIFICATION_CONFLICT` — duplicate active ceremony (start) / revert of a VERIFIED row (complete).
- **403** `PERMISSION_DENIED` — non-`consent:manage` actor (Auditor included); recorded `access.denied`.
