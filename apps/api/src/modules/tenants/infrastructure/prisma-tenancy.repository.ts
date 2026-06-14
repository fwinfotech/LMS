import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';

import { type Department, makeDepartment } from '../domain/department';
import { HandleTakenError } from '../domain/errors';
import type {
  DepartmentRepository,
  ListParams,
  PolicyRepository,
  TenantRepository,
} from '../domain/ports';
import { Tenant, type TenantStatus } from '../domain/tenant';

const db = () => getClient('primary');

const isUniqueViolation = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && 'code' in e && (e as { code?: unknown }).code === 'P2002';

interface TenantRow {
  id: string;
  slug: string;
  name: string;
  status: string;
  contactEmail: string | null;
  defaultLocale: string;
  defaultTimezone: string;
  brandingLogoUrl: string | null;
  brandingPrimary: string | null;
  brandingAccent: string | null;
}

const rehydrate = (r: TenantRow): Tenant =>
  Tenant.rehydrate({
    id: r.id,
    handle: r.slug,
    name: r.name,
    status: r.status as TenantStatus,
    contactEmail: r.contactEmail ?? undefined,
    defaultLocale: r.defaultLocale,
    defaultTimezone: r.defaultTimezone,
    branding: {
      logoUrl: r.brandingLogoUrl ?? undefined,
      primary: r.brandingPrimary ?? undefined,
      accent: r.brandingAccent ?? undefined,
    },
  });

const toRow = (t: Tenant) => {
  const s = t.snapshot();
  return {
    slug: s.handle,
    name: s.name,
    status: s.status,
    contactEmail: s.contactEmail ?? null,
    defaultLocale: s.defaultLocale,
    defaultTimezone: s.defaultTimezone,
    brandingLogoUrl: s.branding.logoUrl ?? null,
    brandingPrimary: s.branding.primary ?? null,
    brandingAccent: s.branding.accent ?? null,
  };
};

@Injectable()
export class PrismaTenantRepository implements TenantRepository {
  async create(tenant: Tenant): Promise<void> {
    const s = tenant.snapshot();
    try {
      await db().$transaction(async (tx) => {
        await tx.tenant.create({ data: { id: s.id, ...toRow(tenant) } });
        for (const ev of tenant.pullEvents()) {
          await appendToOutbox(tx, ev, {
            aggregateType: 'Organization',
            aggregateId: s.id,
            tenantId: s.id,
          });
        }
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new HandleTakenError();
      throw e;
    }
  }

  async save(tenant: Tenant): Promise<void> {
    await db().$transaction(async (tx) => {
      await tx.tenant.update({ where: { id: tenant.id }, data: toRow(tenant) });
      for (const ev of tenant.pullEvents()) {
        await appendToOutbox(tx, ev, {
          aggregateType: 'Organization',
          aggregateId: tenant.id,
          tenantId: tenant.id,
        });
      }
    });
  }

  async findById(id: string): Promise<Tenant | null> {
    const row = await db().tenant.findFirst({ where: { id, deletedAt: null } });
    return row ? rehydrate(row) : null;
  }

  async findByHandle(handle: string): Promise<Tenant | null> {
    const row = await db().tenant.findFirst({ where: { slug: handle, deletedAt: null } });
    return row ? rehydrate(row) : null;
  }

  async list(params: ListParams): Promise<{ items: Tenant[]; total: number }> {
    const where = { deletedAt: null };
    const [rows, total] = await Promise.all([
      db().tenant.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
      }),
      db().tenant.count({ where }),
    ]);
    return { items: rows.map(rehydrate), total };
  }
}

@Injectable()
export class PrismaDepartmentRepository implements DepartmentRepository {
  async create(dept: Department): Promise<void> {
    await db().department.create({
      data: { id: dept.id, tenantId: dept.tenantId, name: dept.name, parentId: dept.parentId },
    });
  }

  async listByTenant(tenantId: string): Promise<Department[]> {
    const rows = await db().department.findMany({
      where: { tenantId, deletedAt: null },
      orderBy: { name: 'asc' },
    });
    return rows.map((r) =>
      makeDepartment({ id: r.id, tenantId: r.tenantId, name: r.name, parentId: r.parentId }),
    );
  }

  async findById(tenantId: string, id: string): Promise<Department | null> {
    const r = await db().department.findFirst({ where: { id, tenantId, deletedAt: null } });
    return r
      ? makeDepartment({ id: r.id, tenantId: r.tenantId, name: r.name, parentId: r.parentId })
      : null;
  }

  async childCount(tenantId: string, id: string): Promise<number> {
    return db().department.count({ where: { tenantId, parentId: id, deletedAt: null } });
  }

  async softDelete(tenantId: string, id: string): Promise<void> {
    await db().department.updateMany({ where: { tenantId, id }, data: { deletedAt: new Date() } });
  }
}

@Injectable()
export class PrismaPolicyRepository implements PolicyRepository {
  async getAll(tenantId: string): Promise<Record<string, string>> {
    const rows = await db().organizationPolicySetting.findMany({ where: { tenantId } });
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  }

  async set(tenantId: string, key: string, value: string): Promise<void> {
    await db().organizationPolicySetting.upsert({
      where: { tenantId_key: { tenantId, key } },
      update: { value },
      create: { tenantId, key, value },
    });
  }
}
