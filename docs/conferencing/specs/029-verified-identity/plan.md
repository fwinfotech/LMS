# Implementation Plan: 029 — Verified Party/Witness Identity

## Technical context
NestJS 11 ESM (apps/api), Prisma 7 (packages/database), strict TS, audit via AuditRecorder, RBAC via @OrgScoped/@RequirePermission, public surfaces via token-in-handler + raw PRISMA. This feature is a SIBLING module (VerifiedIdentityModule) modeled on ConsentModule (012) and GuardianConsentVerification (023).

## Architecture decision: REUSE, not new gate
The 011 required-step framework already defines IDENTITY_CHECK and routes it through RequiredStepsService.evaluateVerdict (inline ALLOWED/'RECORDED' safe default today). 029 binds the REAL verdict there via a NEW IDENTITY_VERDICT_PORT (mirroring ATTENDANCE_VERDICT_PORT byte-for-byte). The participant NO-ADMIT enforcement lives at the media mintToken boundary via a NEW JOIN_IDENTITY_GATE_PORT (mirroring JOIN_CONSENT_GATE_PORT byte-for-byte). Both ports ship with ALLOWED safe-default adapters so every existing test stays green; VerifiedIdentityModule repoints both via useExisting (the ConsentModule precedent). No interface or consumer-service change.

## Control-plane vs media-effect
Control plane (build now, gate-green): the IdentityVerification model + state machine + append-only DB guard, the IdentityVerificationService, the public verify + admin read surfaces, both gate adapters, the audit set. Media/external effect (follow-up): the live IDV vendor adapter behind IDENTITY_PROOFING_PORT, default-bound to the deterministic mock.

## Phases
1. Schema: IdentityVerification model + IdentityVerificationStatus enum + back-relations; migrate --create-only; paste append-only state-guard trigger; migrate.
2. Shared: IDENTITY_VERIFICATION_ACTIONS set + union + index re-export; recorder KNOWN_ACTIONS spread.
3. Ports + mock: identity-proofing.port.ts (+ MockIdentityProofingAdapter), templates/identity-verdict.port.ts (+ Recorded safe default), media/join-identity-gate.port.ts (+ AllowAll safe default).
4. Service + surfaces: IdentityVerificationService (hasVerified single source of truth), public controller, admin controller, DTOs, audit events.
5. Real adapters + wiring: identity-verdict.adapter.ts, join-identity-gate.adapter.ts; VerifiedIdentityModule; repoint in templates.module.ts + media.module.ts; required-steps.service.ts evaluateVerdict delegation; media.service.ts requireVerifiedIdentity; app.module.ts; env flag.
6. Gate: openapi:emit + api-client generate; pnpm -r typecheck && lint && test && build.

## Deferred dependencies
The live IDV vendor (IDENTITY_PROOFING_PORT rebind) — interface unchanged, no reshape.