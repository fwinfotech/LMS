import type { LegalAgreementAcceptanceItemDto } from './dto/legal-agreement-evidence.dto.js';

/** Quote a CSV field (RFC 4180): wrap in quotes, escape inner quotes. */
function csvField(value: string | number | null): string {
  if (value === null) return '';
  const s = String(value);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Feature 026 — serialize the org's legal-agreement acceptances to a self-describing CSV
 * evidence artifact (the consent-export precedent). The header row makes the export
 * self-describing for a regulator/procurement reviewer: it names the EXACT version, the
 * accepting account, the optional signatory, and the timestamp. The body is never included
 * (only its version); the export is org-scoped at the service layer.
 */
export function legalAcceptancesToCsv(
  agreementKey: string,
  items: readonly LegalAgreementAcceptanceItemDto[],
): string {
  const header = [
    'acceptanceId',
    'agreementKey',
    'agreementType',
    'version',
    'acceptedByAccountId',
    'signerName',
    'signerTitle',
    'acceptedAt',
  ];
  const rows = items.map((item) =>
    [
      item.acceptanceId,
      agreementKey,
      item.agreementType,
      item.version,
      item.acceptedByAccountId,
      item.signerName,
      item.signerTitle,
      item.acceptedAt,
    ]
      .map(csvField)
      .join(','),
  );
  return [header.join(','), ...rows].join('\r\n');
}
