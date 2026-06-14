import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import { CONSENT_LEDGER, CONSENT_PURPOSE_REPOSITORY, CRYPTO_SHRED } from '../consent.tokens';
import { deriveStatus, type LedgerEntry } from '../domain/consent-state';
import { NothingToWithdrawError, SubjectErasedError, UnknownPurposeError } from '../domain/errors';
import { sanitizeEvidence } from '../domain/evidence';
import type {
  ConsentLedgerPort,
  ConsentPurposeRepository,
  CryptoShredPort,
  PurposeRow,
} from '../domain/ports';
import { DEFAULT_PURPOSES } from '../domain/purpose';
import type { ConsentHistoryItem, MyConsentsView, PurposeView } from './dto';

const GATED = new Set(DEFAULT_PURPOSES.filter((p) => p.gated).map((p) => p.key));

const toPurposeView = (p: PurposeRow): PurposeView => ({
  key: p.key,
  name: p.name,
  description: p.description,
  defaultBasis: p.defaultBasis,
  wordingVersion: p.wordingVersion,
  gated: GATED.has(p.key),
});

/** Consent ledger use cases (Art. VI/III). Append-only; current state = latest non-expired grant. */
@Injectable()
export class ConsentService {
  constructor(
    @Inject(CONSENT_LEDGER) private readonly ledger: ConsentLedgerPort,
    @Inject(CONSENT_PURPOSE_REPOSITORY) private readonly purposes: ConsentPurposeRepository,
    @Inject(CRYPTO_SHRED) private readonly shred: CryptoShredPort,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  async listPurposes(tenantId: string): Promise<PurposeView[]> {
    await this.purposes.ensureSeeded(tenantId);
    return (await this.purposes.list(tenantId)).filter((p) => p.active).map(toPurposeView);
  }

  /** Record a grant or withdrawal as a new immutable entry (FR-001/002/003). */
  async record(
    tenantId: string,
    subjectId: string,
    purposeKey: string,
    granted: boolean,
    evidence: Readonly<Record<string, unknown>>,
    basisOverride?: string,
  ): Promise<void> {
    await this.assertNotErased(tenantId, subjectId);
    await this.purposes.ensureSeeded(tenantId);
    const purpose = await this.purposes.findByKey(tenantId, purposeKey);
    if (!purpose) throw new UnknownPurposeError(purposeKey);
    const now = this.clock.now();
    if (!granted) {
      const latest = await this.ledger.latest(tenantId, subjectId, purposeKey);
      if (!deriveStatus(purposeKey, latest, purpose.validityDays, now).granted) {
        throw new NothingToWithdrawError(purposeKey);
      }
    }
    await this.shred.ensureKey(tenantId, subjectId); // a per-subject key exists for later crypto-shred
    await this.ledger.append({
      id: this.ids.uuid(),
      tenantId,
      subjectId,
      purpose: purposeKey,
      basis: basisOverride ?? purpose.defaultBasis,
      granted,
      wordingVersion: purpose.wordingVersion,
      evidence: sanitizeEvidence(evidence), // never persist raw PII in the immutable ledger
    });
    await this.audit.record({
      action: granted ? 'consent.granted' : 'consent.withdrawn',
      tenantId,
      actorId: subjectId,
      resource: 'consent',
      resourceId: purposeKey,
      occurredAt: now,
    });
  }

  /** Backs the consent gate (FR-005/006): true only when the latest decision is a non-expired grant. */
  async isGranted(tenantId: string, subjectId: string, purposeKey: string): Promise<boolean> {
    // An erased subject is never "consented", even though the ledger preserves their prior grant.
    if (await this.shred.isErased(tenantId, subjectId)) return false;
    const purpose = await this.purposes.findByKey(tenantId, purposeKey);
    const latest = await this.ledger.latest(tenantId, subjectId, purposeKey);
    return deriveStatus(purposeKey, latest, purpose?.validityDays ?? null, this.clock.now())
      .granted;
  }

  async listMine(tenantId: string, subjectId: string): Promise<MyConsentsView> {
    await this.purposes.ensureSeeded(tenantId);
    const catalogue = (await this.purposes.list(tenantId)).filter((p) => p.active);
    const entries = await this.ledger.listForSubject(tenantId, subjectId);
    const now = this.clock.now();

    const status = catalogue.map((p) => {
      const latest = latestFor(entries, p.key);
      const s = deriveStatus(p.key, latest, p.validityDays, now);
      return {
        purpose: p.key,
        name: p.name,
        granted: s.granted,
        since: s.since?.toISOString() ?? null,
        expiresAt: s.expiresAt?.toISOString() ?? null,
      };
    });

    const history: ConsentHistoryItem[] = [...entries]
      .map((e) => ({
        purpose: e.purpose,
        granted: e.granted,
        basis: e.basis,
        wordingVersion: e.wordingVersion,
        recordedAt: e.createdAt.toISOString(),
      }))
      .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));

    return { status, history };
  }

  private async assertNotErased(tenantId: string, subjectId: string): Promise<void> {
    if (await this.shred.isErased(tenantId, subjectId)) throw new SubjectErasedError();
  }
}

// `entries` arrive pre-sorted newest-first (createdAt desc, id desc) from the repo, so the first
// match for a purpose is the deterministic latest even when timestamps tie.
const latestFor = (
  entries: ReadonlyArray<LedgerEntry & { purpose: string }>,
  purpose: string,
): LedgerEntry | null => entries.find((e) => e.purpose === purpose) ?? null;
