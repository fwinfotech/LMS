<!-- Title must be tagged with the feature ID, e.g. "008-auth-identity-authorization: …" -->

## Feature
- ID: <!-- e.g. 008-auth-identity-authorization -->
- Capability IDs:
- Articles satisfied:

## Summary

## Definition of Done (constitution-inherited — `scaffold/spec-template-dod-block.md`)
- [ ] Tests ship with each code task; unit + integration + contract green (Art. XX)
- [ ] OpenAPI updated, `@repo/api-client` regenerated, no hand-written types (Art. XI)
- [ ] Strict TS, no `any`, on backend and frontend (Art. XVII)
- [ ] Clean/hexagonal layering; use cases free of HTTP/SQL/Redis (Art. III, XII)
- [ ] Tenant-scoped data carries `tenant_id`; no cross-tenant path (Art. IV)
- [ ] Resource-scoped authz in the app layer; no secrets/PII in logs (Art. V)
- [ ] Personal-data flows consent-gated; erasure via crypto-shred (Art. VI)
- [ ] Jobs idempotent + retry-safe; events via outbox, single subscriber (Art. VII, XIV)
- [ ] Error codes + correlation IDs; Idempotency-Key on POSTs; pagination; `/v1` (Art. X)
- [ ] UI via generated client + design system; a11y; i18n; timezone/INR (Art. XV, XVI, XIX)
- [ ] Sensitive actions write append-only, hash-chained audit (Art. II, IX)
- [ ] `pnpm gate` green; one PR tagged with the feature ID

## Hard gate (if applicable)
- [ ] Required invariant suite green (019/020/029)
