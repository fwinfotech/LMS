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
