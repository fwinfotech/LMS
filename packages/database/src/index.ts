export * from './base-repository';
export * from './client';
export * from './generated/client';
export * from './raw-sql';
// VideoMeet (conferencing) tenant-scoping guard — folded in on consolidation M2.
export {
  createTenantClient,
  TENANT_OWNED_MODELS,
  type TenantClient,
  TenantIsolationError,
} from './tenant';
// Tenant-isolation manifest (review H1/H2) — the fail-closed classification the tenant-manifest invariant
// enforces against the live schema (every tenant-column model is force-scoped or explicitly excluded).
export { LMS_TENANT_MODELS, ORG_TENANT_EXCLUDED } from './tenant-manifest';
