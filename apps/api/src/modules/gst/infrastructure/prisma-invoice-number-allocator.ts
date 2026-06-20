import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { InvoiceNumberAllocatorPort, TxClient } from '../domain/ports';
import type { DocType } from '../gst.defaults';

/**
 * FY-bounded gap-free invoice-number allocator (038, FR-009, INV-3/4/5). The ONLY raw-SQL touch.
 *
 * Runs inside the caller's `$transaction`, so the number it returns is committed atomically with the
 * invoice/credit-note insert — a rolled-back finalization (e.g. a duplicate-settlement P2002) consumes no
 * number, and a duplicate `(tenant, number)` insert rolls the allocation back too. The counter row for
 * `(tenant, docType, FY)` is upserted (so a fresh FY starts at 1 — INV-5) then atomically incremented with
 * `UPDATE ... SET next_value = next_value + 1 ... RETURNING`; the UPDATE takes a row lock so concurrent
 * finalizations serialize on the counter and receive contiguous, distinct numbers (INV-4, SC-004).
 */
@Injectable()
export class PrismaInvoiceNumberAllocator implements InvoiceNumberAllocatorPort {
  async allocate(
    tx: TxClient,
    tenantId: string,
    docType: DocType,
    fy: string,
  ): Promise<{ seriesId: string; seqValue: number }> {
    const id = crypto.randomUUID();
    // Ensure the series row exists (starts at next_value = 1 for a new FY). ON CONFLICT no-op keeps the
    // existing counter; the increment below does the allocation under a row lock.
    await tx.$executeRawUnsafe(
      `INSERT INTO invoice_number_series (id, tenant_id, doc_type, financial_year, next_value, created_at, updated_at)
       VALUES ($1::uuid, $2::uuid, $3, $4, 1, now(), now())
       ON CONFLICT (tenant_id, doc_type, financial_year) DO NOTHING`,
      id,
      tenantId,
      docType,
      fy,
    );

    const rows = await tx.$queryRawUnsafe<Array<{ id: string; next_value: number }>>(
      `UPDATE invoice_number_series
       SET next_value = next_value + 1, updated_at = now()
       WHERE tenant_id = $1::uuid AND doc_type = $2 AND financial_year = $3
       RETURNING id, (next_value - 1) AS next_value`,
      tenantId,
      docType,
      fy,
    );

    const row = rows[0];
    if (!row) throw new Error('Failed to allocate an invoice number');
    return { seriesId: row.id, seqValue: Number(row.next_value) };
  }
}

/** Convenience for callers outside an existing transaction (opens one). */
export const allocateInNewTransaction = (
  allocator: InvoiceNumberAllocatorPort,
  tenantId: string,
  docType: DocType,
  fy: string,
): Promise<{ seriesId: string; seqValue: number }> =>
  getClient('primary').$transaction((tx) => allocator.allocate(tx, tenantId, docType, fy));
