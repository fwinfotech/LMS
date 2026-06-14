import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import type { Principal } from '../../auth/application/policy.service';
import { PolicyService } from '../../auth/application/policy.service';
import { MediaNotDeliverableError, MediaNotFoundError, MediaNotOwnerError } from '../domain/errors';
import { MediaAsset, type MediaSnapshot } from '../domain/media-asset';
import { validateUpload } from '../domain/policy';
import type {
  ContentTypeVerifierPort,
  MalwareScanPort,
  MediaAssetRepository,
  ObjectStoragePort,
  SignedDownload,
} from '../domain/ports';
import {
  CONTENT_VERIFIER,
  MALWARE_SCAN,
  MEDIA_ASSET_REPOSITORY,
  OBJECT_STORAGE,
} from '../media.tokens';

const DOWNLOAD_TTL_S = 15 * 60;

export interface UploadView {
  assetId: string;
  storageKey: string;
  uploadUrl: string;
  fields: Record<string, string>;
  state: string;
}
export interface AssetView {
  id: string;
  filename: string;
  declaredType: string;
  actualType: string | null;
  sizeBytes: number;
  state: string;
  scanResult: string | null;
}

const toAssetView = (s: MediaSnapshot): AssetView => ({
  id: s.id,
  filename: s.filename,
  declaredType: s.declaredType,
  actualType: s.actualType,
  sizeBytes: s.sizeBytes,
  state: s.state,
  scanResult: s.scanResult,
});

const sanitize = (name: string): string =>
  name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 200) || 'file';

/** Media upload/scan/delivery use cases (Art. VII/IX). Bytes flow direct to storage, never via the API. */
@Injectable()
export class MediaService {
  constructor(
    @Inject(MEDIA_ASSET_REPOSITORY) private readonly repo: MediaAssetRepository,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStoragePort,
    @Inject(CONTENT_VERIFIER) private readonly verifier: ContentTypeVerifierPort,
    @Inject(MALWARE_SCAN) private readonly scanner: MalwareScanPort,
    private readonly policy: PolicyService,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  async register(
    actor: Principal,
    input: { filename: string; contentType: string; sizeBytes: number; intentKey?: string },
  ): Promise<UploadView> {
    validateUpload(input.contentType, input.sizeBytes);
    if (input.intentKey !== undefined) {
      const existing = await this.repo.findByIntent(actor.tenantId, input.intentKey);
      if (existing) {
        const signed = await this.storage.signUpload(existing.storageKey, existing.declaredType);
        return {
          assetId: existing.id,
          storageKey: existing.storageKey,
          uploadUrl: signed.url,
          fields: signed.fields,
          state: existing.state,
        };
      }
    }
    const id = this.ids.uuid();
    const storageKey = `${actor.tenantId}/${id}/${sanitize(input.filename)}`;
    const signed = await this.storage.signUpload(storageKey, input.contentType);
    const asset = MediaAsset.register({
      id,
      tenantId: actor.tenantId,
      ownerId: actor.accountId,
      intentKey: input.intentKey ?? null,
      filename: input.filename,
      declaredType: input.contentType,
      sizeBytes: input.sizeBytes,
      storageKey,
      occurredAt: this.clock.now(),
    });
    await this.repo.create(asset);
    await this.audit.record({
      action: 'media.upload_registered',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'media',
      resourceId: id,
      occurredAt: this.clock.now(),
    });
    return {
      assetId: id,
      storageKey,
      uploadUrl: signed.url,
      fields: signed.fields,
      state: 'pending',
    };
  }

  /** Called after the client finishes the direct upload: verify content-type + scan, then resolve state. */
  async complete(actor: Principal, id: string): Promise<AssetView> {
    const asset = await this.load(actor, id);
    asset.beginProcessing();
    const declared = asset.snapshot().declaredType;
    const actualType = await this.verifier.verify(asset.storageKey, declared);
    const scan = await this.scanner.scan(asset.storageKey);
    asset.resolve(actualType, scan, this.clock.now());
    await this.repo.save(asset);
    return toAssetView(asset.snapshot());
  }

  async get(actor: Principal, id: string): Promise<AssetView> {
    return toAssetView((await this.load(actor, id)).snapshot());
  }

  async getDownload(actor: Principal, id: string): Promise<SignedDownload> {
    const asset = await this.load(actor, id);
    if (!asset.deliverable) throw new MediaNotDeliverableError();
    const signed = await this.storage.signDownload(asset.storageKey, DOWNLOAD_TTL_S);
    await this.audit.record({
      action: 'media.download_link_issued',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'media',
      resourceId: id,
      occurredAt: this.clock.now(),
    });
    return signed;
  }

  async remove(actor: Principal, id: string): Promise<void> {
    const asset = await this.load(actor, id);
    asset.markDeleted(this.clock.now());
    await this.repo.save(asset);
  }

  private async load(actor: Principal, id: string): Promise<MediaAsset> {
    const asset = await this.repo.findById(actor.tenantId, id);
    if (!asset) throw new MediaNotFoundError();
    if (
      !this.policy.canManageResource(actor, { tenantId: asset.tenantId, ownerId: asset.ownerId })
    ) {
      throw new MediaNotOwnerError();
    }
    return asset;
  }
}
