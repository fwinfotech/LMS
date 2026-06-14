import type { MediaAsset, MediaSnapshot } from './media-asset';

export interface SignedUpload {
  url: string;
  fields: Record<string, string>;
}
export interface SignedDownload {
  url: string;
  expiresAt: string;
}

/** Object storage + CDN behind a port (Art. VII/IX) — bytes never proxy through the API (§16, FR-002). */
export interface ObjectStoragePort {
  signUpload(storageKey: string, contentType: string): Promise<SignedUpload>;
  signDownload(storageKey: string, ttlSeconds: number): Promise<SignedDownload>;
}

/** Verifies the stored bytes' real content type via magic-byte sniffing (FR-003). Returns actual type. */
export interface ContentTypeVerifierPort {
  verify(storageKey: string, declaredType: string): Promise<string | null>;
}

/** Malware/safety scan (FR-006). Off the request path in production. */
export interface MalwareScanPort {
  scan(storageKey: string): Promise<'clean' | 'infected' | 'error'>;
}

export interface MediaAssetRepository {
  create(asset: MediaAsset): Promise<void>;
  save(asset: MediaAsset): Promise<void>;
  findById(tenantId: string, id: string): Promise<MediaAsset | null>;
  findByIntent(tenantId: string, intentKey: string): Promise<MediaSnapshot | null>;
}
