import { Injectable } from '@nestjs/common';
import { correlationId as newCorrelationId } from '@repo/conferencing-domain';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import type { GstProfileViewDto, SetGstProfileDto } from './dto/gst-invoicing.dto.js';
import { InvoiceEvents } from './invoice-events.js';

/**
 * Feature 024 (T010) — the per-org GST profile read/upsert service. REQUEST-scoped (it reads
 * through the tenant client and is only used by the HTTP controller — never the sweeper/webhook).
 * `get()` returns the saved profile or null. `set()` upserts it + emits billing.gst_profile_set
 * IN THE SAME TRANSACTION through AuditRecorder (a failed audit rolls back the write — no
 * unaudited path). The supplier/customer GSTIN is a BUSINESS id (not personal PII); the audit
 * payload carries the changed config facts only.
 */
@Injectable()
export class GstProfileService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly audit: AuditRecorder,
  ) {}

  /** GET — the org's GST profile, or null (org-scoped via the tenant client). */
  async get(): Promise<GstProfileViewDto | null> {
    const row = await this.tenantPrisma.tenant.billingGstProfile.findUnique({
      where: { organizationId: this.tenantPrisma.organizationId },
    });
    return row === null ? null : this.toView(row);
  }

  /**
   * PUT — upsert + audit in one transaction. The supplierStateCode of a new B2C/unregistered
   * customer defaults the place of supply to the supplier state (the DTO supplies place of
   * supply explicitly; intra/inter-state is decided at issue time from these two).
   */
  async set(dto: SetGstProfileDto, actorAccountId: string): Promise<GstProfileViewDto> {
    const orgId = this.tenantPrisma.organizationId;
    const cid = newCorrelationId();
    const raw = this.tenantPrisma.raw;

    const existing = await raw.billingGstProfile.findUnique({
      where: { organizationId: orgId },
    });

    const data = {
      supplierLegalName: dto.supplierLegalName,
      supplierGstin: dto.supplierGstin,
      supplierStateCode: dto.supplierStateCode,
      customerGstin: dto.customerGstin ?? null,
      placeOfSupplyStateCode: dto.placeOfSupplyStateCode,
    };

    const saved = await raw.$transaction(async (tx) => {
      const row = await tx.billingGstProfile.upsert({
        where: { organizationId: orgId },
        create: { organizationId: orgId, ...data },
        update: data,
      });

      await this.audit.record(
        InvoiceEvents.gstProfileSet({
          organizationId: orgId,
          actorAccountId,
          correlationId: cid,
          oldValue:
            existing === null
              ? null
              : {
                  supplierStateCode: existing.supplierStateCode,
                  placeOfSupplyStateCode: existing.placeOfSupplyStateCode,
                  supplierLegalName: existing.supplierLegalName,
                },
          newValue: {
            supplierStateCode: data.supplierStateCode,
            placeOfSupplyStateCode: data.placeOfSupplyStateCode,
            supplierLegalName: data.supplierLegalName,
            hasCustomerGstin: data.customerGstin !== null,
          },
        }),
        tx,
      );

      return row;
    });

    return this.toView(saved);
  }

  private toView(row: {
    supplierLegalName: string;
    supplierGstin: string;
    supplierStateCode: string;
    customerGstin: string | null;
    placeOfSupplyStateCode: string;
    updatedAt: Date | null;
  }): GstProfileViewDto {
    return {
      supplierLegalName: row.supplierLegalName,
      supplierGstin: row.supplierGstin,
      supplierStateCode: row.supplierStateCode,
      customerGstin: row.customerGstin,
      placeOfSupplyStateCode: row.placeOfSupplyStateCode,
      updatedAt: row.updatedAt === null ? null : row.updatedAt.toISOString(),
    };
  }
}
