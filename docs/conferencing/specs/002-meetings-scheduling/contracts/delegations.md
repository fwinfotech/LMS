# Contract: Scheduling delegation (Assistant → Host)

Conventions & codes: [README.md](./README.md). Design: research R5; spec FR-027, US8, C5. A live
`MeetingDelegation` lets an Assistant create/edit/cancel meetings on a specific Host/Practitioner's
behalf; the meeting's host is the practitioner, the audit actor is the Assistant.

---

## POST /orgs/:orgId/delegations

Grant an Assistant delegation to schedule for a host. Permission: `meeting:delegate:manage`
(Owner, Admin). (A Host granting an Assistant to act for themselves may also be permitted — recorded
as a V1 option; MVP grants this to Owner/Admin to keep separation-of-duties strict.)

**Request** `{ "hostAccountId": "<uuid>", "assistantAccountId": "<uuid>" }`

| Status | Body / code | When |
|---|---|---|
| 201 | `{ "delegation": DelegationDto }` | both accounts must be ACTIVE members of the org (else 404 — tenant invisibility); host must hold a host-capable role (Host/Owner/Admin); a duplicate live grant is idempotent (returns the existing one) |
| 400 | `VALIDATION_FAILED` | host == assistant, or role mismatch |
| 403 | `PERMISSION_DENIED` / `MFA_ENROLLMENT_REQUIRED` | lacks `meeting:delegate:manage` (privileged → MFA-gated, mirrors 001 privileged actions) |

**Audit**: `delegation.granted`.

## GET /orgs/:orgId/delegations

Permission: `meeting:delegate:manage` (Owner/Admin) or `meeting:read` scoped to self (an Assistant
may list delegations granted to them; a Host may list delegations to act for them). Query:
`?hostAccountId=&assistantAccountId=&limit=&cursor=`.

**200** `{ "items": DelegationDto[], "nextCursor": string|null }`.

## DELETE /orgs/:orgId/delegations/:delegationId

Revoke a delegation. Permission: `meeting:delegate:manage`. **204**; 404 unknown/foreign id; 409 if
already revoked. After revocation the Assistant can no longer create/edit/cancel for that host
(subsequent attempts → 403 `DELEGATION_REQUIRED`). Existing meetings already created for the host are
unaffected (they belong to the host).

**Audit**: `delegation.revoked`.

---

## Enforcement (FR-027, US8)

- **Guard vs. service-layer split (R5)**: the role-only `PermissionsGuard` accepts the Assistant on
  the meeting write endpoints because the Assistant role holds `meeting:create/update/cancel` (the
  guard has no alternative-permission path, so withholding the permission would block delegated
  scheduling before the delegation check could run). The **live-delegation requirement is enforced in
  the MeetingsService**, mirroring the Host own-scope pattern (role holds the permission; the
  ownership/delegation restriction is a data-access/service concern).
- An Assistant calling `POST /orgs/:orgId/meetings` with `hostAccountId = <host>` requires a live
  delegation for `(host, assistant)`; absence ⇒ **403 `DELEGATION_REQUIRED`** (audited as
  `access.denied`, reusing 001's denial event).
- A successful delegated create sets `Meeting.hostAccountId = <host>` and
  `Meeting.createdByAccountId = <assistant>`; the `meeting.created` audit event's actor is the
  Assistant (FR-027, US8-AS1).
- Edit/cancel by the Assistant within delegation scope is permitted and audited with the Assistant
  as actor (US8-AS3).
- Participant/Client and Auditor are denied all create/edit/cancel; an Auditor write attempt is
  denied **and recorded** (FR-026, US8-AS4) — covered by the auditor-write-attempts suite (inherited
  from 001's pattern).

```ts
DelegationDto = {
  id, hostAccountId, assistantAccountId, grantedByAccountId,
  createdAt, revokedAt: string|null
}
```
