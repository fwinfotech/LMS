export * from './base-repository';
export * from './client';
export * from './generated/client';
export * from './raw-sql';
// Tenant-isolation manifest (review H1/H2) — the fail-closed classification the tenant-manifest invariant
// enforces against the live schema (every tenantId model is registered).
export { LMS_TENANT_MODELS } from './tenant-manifest';
