import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@repo/database';
import { correlationId as newCorrelationId } from '@repo/shared';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { AppException } from '../common/app.exception.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import type { InvoiceIrnDto } from './dto/gst-invoicing.dto.js';
import { EINVOICE_PORT, type EInvoicePort } from './einvoice.port.js';
import { InvoiceEvents } from './invoice-events.js';

/**
 * Feature 024 (T012) — the e-invoice / IRN read+generate service. REQUEST-scoped: it RESOLVES
 * the invoice through the tenant client (a foreign org → NOT_FOUND), generates a deterministic
 * IRN via the bound EInvoicePort (MockEInvoiceAdapter — no network), and idempotently stamps
 * ONE InvoiceIrn row (invoiceId @unique). A re-POST returns the SAME existing row (the P2002
 * idempotency primitive), never a second IRN, never a mutation of the source invoice. Audits
 * invoice.einvoice_generated only on first generation.
 */
@Injectable()
export class EInvoiceService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(EINVOICE_PORT) private readonly einvoice: EInvoicePort,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly audit: AuditRecorder,
  ) {}

  /** POST — generate (or return the existing) IRN for an invoice. Idempotent. */
  async generate(
    invoiceId: string,
    actorAccountId: string,
  ): Promise<InvoiceIrnDto> {
    if (!this.env.eInvoiceEnabled) {
      throw new AppException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'EINVOICE_DISABLED',
        'E-invoicing is disabled',
      );
    }
    const orgId = this.tenantPrisma.organizationId;
    const invoice = await this.tenantPrisma.tenant.invoice.findFirst({
      where: { id: invoiceId, organizationId: orgId },
      include: { lineItems: false },
    });
    if (invoice === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Invoice not found');
    }

    // Idempotent: an existing IRN row short-circuits (re-POST returns the same IRN).
    const existing = await this.tenantPrisma.tenant.invoiceIrn.findUnique({
      where: { invoiceId },
    });
    if (existing !== null) {
      return this.toView(existing);
    }

    const profile = await this.prisma.billingGstProfile.findUnique({
      where: { organizationId: orgId },
    });

    const result = this.einvoice.generateIrn({
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      supplierGstin: invoice.supplierGstin ?? profile?.supplierGstin ?? '',
      customerGstin: profile?.customerGstin ?? null,
      placeOfSupplyStateCode:
        invoice.placeOfSupplyStateCode ?? profile?.placeOfSupplyStateCode ?? '',
      totalMinor: invoice.totalMinor,
      taxAmountMinor: invoice.taxAmountMinor,
      currency: invoice.currency,
    });

    const cid = newCorrelationId();
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.invoiceIrn.create({
          data: {
            organizationId: orgId,
            invoiceId: invoice.id,
            irn: result.irn,
            ackNumber: result.ackNumber,
            ackDate: result.ackDate,
            signedQrPayload: result.signedQrPayload,
            status: 'GENERATED',
          },
        });
        await this.audit.record(
          InvoiceEvents.eInvoiceGenerated({
            organizationId: orgId,
            actorAccountId,
            correlationId: cid,
            invoiceId: invoice.id,
            newValue: { ackNumber: result.ackNumber, status: 'GENERATED' },
          }),
          tx,
        );
        return created;
      });
      return this.toView(row);
    } catch (error) {
      // A concurrent generate won the invoiceId @unique — return the committed row (idempotent).
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const row = await this.tenantPrisma.tenant.invoiceIrn.findUnique({
          where: { invoiceId },
        });
        if (row !== null) return this.toView(row);
      }
      throw error;
    }
  }

  /** GET — the IRN row for an invoice, or 404 if none / foreign. */
  async get(invoiceId: string): Promise<InvoiceIrnDto> {
    const orgId = this.tenantPrisma.organizationId;
    // Confirm the invoice belongs to this org first (a foreign invoiceId → 404).
    const invoice = await this.tenantPrisma.tenant.invoice.findFirst({
      where: { id: invoiceId, organizationId: orgId },
    });
    if (invoice === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Invoice not found');
    }
    const row = await this.tenantPrisma.tenant.invoiceIrn.findUnique({
      where: { invoiceId },
    });
    if (row === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'IRN not generated');
    }
    return this.toView(row);
  }

  private toView(row: {
    invoiceId: string;
    irn: string;
    ackNumber: string;
    ackDate: Date;
    signedQrPayload: string;
    status: string;
  }): InvoiceIrnDto {
    return {
      invoiceId: row.invoiceId,
      irn: row.irn,
      ackNumber: row.ackNumber,
      ackDate: row.ackDate.toISOString(),
      signedQrPayload: row.signedQrPayload,
      status: row.status,
    };
  }
}
