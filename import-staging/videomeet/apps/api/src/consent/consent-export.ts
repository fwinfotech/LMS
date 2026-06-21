import type { ConsentAcceptanceItemDto } from './dto/consent-evidence.dto.js';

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
 * Serialize acceptances to a self-describing CSV evidence artifact (the 006/009 export
 * precedent). Facts only — subject/actor are pseudonymous ids, never names; never the notice
 * body. The header row makes the export self-describing for a regulator/court.
 */
export function acceptancesToCsv(
  policyKey: string,
  items: readonly ConsentAcceptanceItemDto[],
): string {
  const header = [
    'recordId',
    'policyKey',
    'version',
    'decision',
    'subjectType',
    'subjectId',
    'actorType',
    'actorId',
    'onBehalfBasis',
    'relationship',
    'meetingId',
    // Feature 023 — acknowledgment provenance (PII-free; never the raw acknowledgmentText).
    'presentedLocale',
    'acknowledgmentMethod',
    'createdAt',
  ];
  const rows = items.map((item) =>
    [
      item.recordId,
      policyKey,
      item.version,
      item.decision,
      item.subject.type,
      item.subject.accountId ?? item.subject.guestId ?? null,
      item.actor.type,
      item.actor.accountId ?? item.actor.guestId ?? null,
      item.onBehalfBasis,
      item.relationship,
      item.meetingId,
      item.presentedLocale,
      item.acknowledgmentMethod,
      item.createdAt,
    ]
      .map(csvField)
      .join(','),
  );
  return [header.join(','), ...rows].join('\r\n');
}
