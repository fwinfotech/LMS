# Contracts: Admin Experience (consumed reads)

**Feature ID:** `031-admin-experience`

No new routes are authored by this feature. The admin console consumes existing OpenAPI 3.1 reads owned
by other backends. All are `/v1`, org/tenant-scoped and role-gated server-side, and (for audit)
redaction-aware. The console adds zero client-side trust.

| Area | Read (consumed) | Owning feature | UI hook (`apps/admin/src/lib/api-hooks.ts`) | View type |
|---|---|---|---|---|
| Overview | `GET /v1/analytics/platform-health` | 027 | `usePlatformHealth` | `Record<string, number>` |
| Overview | `GET /v1/analytics/role-distribution` | 027 | `useRoleDistribution` | `Record<string, number>` |
| Reports | `GET /v1/analytics/completion` | 027 | `useCompletionReport` | `CourseCompletion[]` |
| Audit | `GET /v1/audit` (redacted, read-only) | 025 | `useAuditLog` | `AuditEntry[]` |
| Audit | `GET /v1/audit/verify` (chain integrity) | 025 | `useAuditVerify` | `{ valid: boolean; count: number }` |
| Integrations | `GET /v1/integrations/webhooks/endpoints` | 028 | `useWebhookEndpoints` | `WebhookEndpoint[]` |
| Integrations | `GET /v1/integrations/api-keys` (secret masked → `prefix`) | 028 | `useApiKeys` | `ApiKeyRow[]` |
| Retention | `GET /v1/retention/policy` | 026 | `useRetentionPolicy` | `RetentionPolicy` |
| Organizations | organizations list (authed transport) | 006 | `organizations.tsx` | — |

## Notes

- **Read-only audit:** no edit/delete route is consumed or exposed; `GET /v1/audit/verify` re-derives the
  hash chain and the UI shows the result as an integrity badge (Art. II/IX).
- **Secret masking:** `ApiKeyRow.prefix` is non-secret; 028 never returns a full secret after creation,
  so the UI cannot display one (Art. V).
- **Redaction:** the `AuditEntry` shape (action, actorId, resource, resourceId, createdAt) excludes raw
  PII payloads; redaction is server-enforced and the UI binds only to what is returned (Art. VI).
- **Deviation (Art. XI):** these reads are currently typed via local view interfaces in `api-hooks.ts`
  rather than fully through the generated `@repo/api-client`. Reconciling them with the generated client
  (adding any missing fields to the owning backends' contracts and regenerating) is a documented
  follow-up.
