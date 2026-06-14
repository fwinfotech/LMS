import type { Department } from './department';
import type { Tenant } from './tenant';

export interface ListParams {
  page: number;
  limit: number;
}

export interface TenantRepository {
  create(tenant: Tenant): Promise<void>;
  save(tenant: Tenant): Promise<void>;
  findById(id: string): Promise<Tenant | null>;
  findByHandle(handle: string): Promise<Tenant | null>;
  list(params: ListParams): Promise<{ items: Tenant[]; total: number }>;
}

export interface DepartmentRepository {
  create(dept: Department): Promise<void>;
  /** Live (non-soft-deleted) departments for a tenant. */
  listByTenant(tenantId: string): Promise<Department[]>;
  findById(tenantId: string, id: string): Promise<Department | null>;
  childCount(tenantId: string, id: string): Promise<number>;
  softDelete(tenantId: string, id: string): Promise<void>;
}

export interface PolicyRepository {
  getAll(tenantId: string): Promise<Record<string, string>>;
  set(tenantId: string, key: string, value: string): Promise<void>;
}
