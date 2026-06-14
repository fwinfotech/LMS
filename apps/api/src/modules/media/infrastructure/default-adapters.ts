import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { MediaAvailabilityPort } from '../../lessons/domain/ports';
import type {
  ContentTypeVerifierPort,
  MalwareScanPort,
  ObjectStoragePort,
  SignedDownload,
  SignedUpload,
} from '../domain/ports';

const db = () => getClient('primary');

/**
 * Local stand-in for object storage + CDN. A real deployment swaps in an S3/GCS + CloudFront/Cloudflare
 * adapter; the signed URLs here are inert placeholders so the lifecycle is exercisable end-to-end.
 */
@Injectable()
export class LocalObjectStorage implements ObjectStoragePort {
  async signUpload(storageKey: string): Promise<SignedUpload> {
    return { url: `https://storage.local/${encodeURIComponent(storageKey)}?upload=1`, fields: {} };
  }
  async signDownload(storageKey: string, ttlSeconds: number): Promise<SignedDownload> {
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
    return {
      url: `https://cdn.local/${encodeURIComponent(storageKey)}?exp=${Date.parse(expiresAt)}`,
      expiresAt,
    };
  }
}

/** Trusts the declared type until a real magic-byte sniffer is wired (013 provider). */
@Injectable()
export class TrustingContentVerifier implements ContentTypeVerifierPort {
  async verify(_storageKey: string, declaredType: string): Promise<string | null> {
    return declaredType;
  }
}

/** Reports clean until a real malware scanner is wired (013 provider). */
@Injectable()
export class CleanMalwareScan implements MalwareScanPort {
  async scan(): Promise<'clean' | 'infected' | 'error'> {
    return 'clean';
  }
}

/** Real implementation of 012's MediaAvailabilityPort: an assetKey is available only when its asset is. */
@Injectable()
export class MediaAvailabilityAdapter implements MediaAvailabilityPort {
  async unavailable(tenantId: string, assetKeys: readonly string[]): Promise<string[]> {
    if (assetKeys.length === 0) return [];
    const rows = await db().mediaAsset.findMany({
      where: { tenantId, id: { in: [...assetKeys] }, state: 'available' },
      select: { id: true },
    });
    const available = new Set(rows.map((r) => r.id));
    return assetKeys.filter((k) => !available.has(k));
  }
}
