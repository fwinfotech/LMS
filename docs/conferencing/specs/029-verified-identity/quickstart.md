# Quickstart: Verified Party/Witness Identity (029)

How to exercise feature 029 locally. Identity proofing is **mock/no-live**: `MockIdentityProofingAdapter` is bound behind `IDENTITY_PROOFING_PORT` (deterministic — the reserved `MOCK_REJECT` challenge → REJECTED, anything else → VERIFIED); NO live IDV vendor runs in dev/tests. References [data-model.md](./data-model.md), [contracts/](./contracts/), and the [plan](./plan.md); does not duplicate field lists or implementation bodies.

## Prerequisites

- Postgres dev cluster up on `localhost:5434` (see `memory/local-db-setup.md`).
- From repo root, install + generate the Prisma client: `pnpm install`.
- `DATABASE_URL = postgresql://videomeet:videomeet@localhost:5434/videomeet`.

## 1. Apply the additive migration

```bash
pnpm --filter @repo/database migrate:dev -- --name 029_identity_verification
```
Adds the `IdentityVerification` model + `IdentityVerificationStatus` enum + the `Organization` / `Meeting` back-relations, plus the `identity_verification_immutable()` append-only/state-guard trigger (in the migration tail + `migrations-extra/append_only.sql`). Verify the change is additive:
```bash
pnpm --filter @repo/database exec prisma migrate status
```

## 2. Configure env (mock/no-live default)

`apps/api/.env` — the proofing port stays on the deterministic mock:
```
IDENTITY_PROOFING_LIVE_ENABLED=false   # default; a live IDV vendor is a documented follow-up
```

## 3. Regenerate the API contract + client (after the controllers exist)

```bash
pnpm --filter @repo/api-client generate   # runs openapi:emit first, then regenerates packages/api-client/src/schema.ts
```

## 4. Create an identity-gated meeting and prove NO-ADMIT (US1)

A meeting created from a template that carries an `IDENTITY_CHECK` required step (the LEGAL/tele-law template) is identity-gated. A party/witness joins and presents a 002 `guest_session` token.

1. **Try to mint a media credential before verifying** — `POST /session/{meetingId}/media/token` with the guest session token. → **403 `IDENTITY_REQUIRED`** (default-deny: no standing VERIFIED record). No media session is created, and `identity_verification.join_denied` is recorded (PII-free, target = the meeting).
2. **Run the proofing ceremony** — `POST /session/{meetingId}/identity/verify`, `@Public()`, body `{ sessionToken, challenge?, correlationId? }`. The deterministic mock VERIFIES (no/any challenge). Response `IdentityVerificationDto`: `{ id, meetingId, subjectKey, status: "VERIFIED", method: "MOCK_AUTO", rejectedReason: null, verifiedAt, createdAt }`. Emits `identity_verification.started` (once) + `identity_verification.verified`.
3. **Retry the mint** — `POST /session/{meetingId}/media/token` → **201** with a `mediaToken` (NO-ADMIT lifts on VERIFIED).
4. **Self-read status** — `GET /session/{meetingId}/identity/status` (`@Public()`, session token as Bearer or `?sessionToken=`) → the subject's own current record (NOT audited).

## 5. The REJECTED branch stays blocked (US1, default-deny)

1. `POST /session/{meetingId}/identity/verify` with `{ sessionToken, challenge: "MOCK_REJECT" }` → `status: "REJECTED"`, `rejectedReason: "MOCK_REJECT"`. Emits `identity_verification.rejected`.
2. Retry the media mint → **403 `IDENTITY_REQUIRED`** (a REJECTED subject is not admitted; FR-007).

## 6. The host required-step satisfy gate (US2)

1. As the host, attempt `POST /session/{meetingId}/required-steps/IDENTITY_CHECK/satisfy` while NO subject is VERIFIED → **403 `REQUIRED_STEP_BYPASS_DENIED`**; the step stays `PENDING` (the verdict is `BLOCKED`, source `IDENTITY_PENDING` — no silent skip, FR-003).
2. Have any required subject verify (step 4 above).
3. Retry the satisfy → **200**, step `status: "SATISFIED"`, `satisfactionSource: "IDENTITY_VERIFIED"`. The host verdict (`hasAnyVerified`) and the media gate (`hasVerified`) read the SAME table, so they AGREE.

## 7. Auditor evidence read (US3)

`GET /orgs/{orgId}/meetings/{meetingId}/identity-verifications` — `@OrgScoped` + `@RequirePermission('consent:read')` (Owner / Admin / Auditor). Returns `IdentityVerificationListDto` `{ meetingId, verifications: IdentityVerificationDto[] }` — PII-free (status / method / verifiedAt only; no `subjectAccountId` in the DTO). A foreign `:orgId` / `:meetingId` resolves to an empty list (tenant isolation); a caller lacking the permission → **403**.

## 8. No-step pass-through (FR-008, backward-compat)

Create an OPEN meeting with NO required steps and mint a media credential → **201** directly. A meeting without an `IDENTITY_CHECK` step is NOT identity-gated; the safe-default and the real adapter both resolve `ALLOWED`, so existing meetings are unaffected.

## 9. Idempotency + append-only (FR-006, FR-002)

1. Call `POST /session/{meetingId}/identity/verify` twice for the same subject → the SAME `id`, exactly one row on the `@@unique([organizationId, meetingId, subjectKey])`, and `identity_verification.started` emitted ONCE.
2. A direct SQL `UPDATE identity_verification SET status='PENDING'` / `SET "verifiedAt"=NULL` on a VERIFIED row, or a `DELETE`, is refused by the `identity_verification_immutable()` trigger.

## 10. Run the gates (all green)

```bash
pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build
```
Targeted spec files: `apps/api/test/identity-verification.spec.ts` (the critical-path invariants), `identity-verification-immutability.spec.ts` (the DB guard), `identity-proofing-mock.spec.ts` (deterministic mock), `identity-verification-audit-catalog.spec.ts` (no-unaudited-path + PII-free constructors).
