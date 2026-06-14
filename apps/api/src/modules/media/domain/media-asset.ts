import { AggregateRoot, type DomainEvent } from '@repo/shared-kernel';

export type MediaState = 'pending' | 'scanning' | 'available' | 'quarantined' | 'deleted';
export type ScanOutcome = 'clean' | 'infected' | 'error';

export interface MediaSnapshot {
  id: string;
  tenantId: string;
  ownerId: string;
  intentKey: string | null;
  filename: string;
  declaredType: string;
  actualType: string | null;
  sizeBytes: number;
  storageKey: string;
  state: MediaState;
  scanResult: string | null;
}

/** Media asset aggregate (Art. II). An asset is only deliverable after type-verify + clean AV scan. */
export class MediaAsset extends AggregateRoot<string> {
  private constructor(private s: MediaSnapshot) {
    super(s.id);
  }

  static register(input: {
    id: string;
    tenantId: string;
    ownerId: string;
    intentKey: string | null;
    filename: string;
    declaredType: string;
    sizeBytes: number;
    storageKey: string;
    occurredAt: Date;
  }): MediaAsset {
    const a = new MediaAsset({
      id: input.id,
      tenantId: input.tenantId,
      ownerId: input.ownerId,
      intentKey: input.intentKey,
      filename: input.filename,
      declaredType: input.declaredType,
      actualType: null,
      sizeBytes: input.sizeBytes,
      storageKey: input.storageKey,
      state: 'pending',
      scanResult: null,
    });
    a.addEvent(a.event('MediaUploadRegistered', input.occurredAt));
    return a;
  }

  static rehydrate(s: MediaSnapshot): MediaAsset {
    return new MediaAsset(s);
  }

  get tenantId(): string {
    return this.s.tenantId;
  }
  get ownerId(): string {
    return this.s.ownerId;
  }
  get storageKey(): string {
    return this.s.storageKey;
  }
  get state(): MediaState {
    return this.s.state;
  }
  get deliverable(): boolean {
    return this.s.state === 'available';
  }

  beginProcessing(): void {
    if (this.s.state === 'pending') this.s.state = 'scanning';
  }

  /** Resolve verification + scan into the terminal state (FR-003/005/006/007). Idempotent once terminal. */
  resolve(actualType: string | null, scan: ScanOutcome, now: Date): void {
    if (
      this.s.state === 'available' ||
      this.s.state === 'quarantined' ||
      this.s.state === 'deleted'
    ) {
      return;
    }
    if (actualType !== null && actualType !== this.s.declaredType) {
      this.s.state = 'quarantined';
      this.s.scanResult = 'type_mismatch';
      this.addEvent(this.event('MediaQuarantined', now, { reason: 'type_mismatch' }));
      return;
    }
    if (scan === 'clean') {
      this.s.actualType = actualType ?? this.s.declaredType;
      this.s.state = 'available';
      this.s.scanResult = 'clean';
      this.addEvent(this.event('MediaAvailable', now));
    } else if (scan === 'infected') {
      this.s.state = 'quarantined';
      this.s.scanResult = 'infected';
      this.addEvent(this.event('MediaQuarantined', now, { reason: 'infected' }));
    } else {
      this.s.scanResult = 'error'; // transient — stays 'scanning', retryable (FR-007)
    }
  }

  markDeleted(now: Date): void {
    if (this.s.state === 'deleted') return;
    this.s.state = 'deleted';
    this.addEvent(this.event('MediaDeleted', now));
  }

  snapshot(): MediaSnapshot {
    return { ...this.s };
  }

  private event(name: string, occurredAt: Date, extra: Record<string, unknown> = {}): DomainEvent {
    return { name, occurredAt, tenantId: this.s.tenantId, payload: { assetId: this.id, ...extra } };
  }
}
