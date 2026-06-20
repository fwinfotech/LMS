import { describe, expect, it } from 'vitest';

import {
  DEFAULT_ALLOWED_CONTENT_TYPES,
  DEFAULT_DOWNLOAD_TTL_SEC,
  DEFAULT_MAX_FILE_SIZE,
  DEFAULT_UPLOAD_TTL_SEC,
  isAllowedContentType,
  loadStorageConfig,
} from './config';

describe('StorageConfig', () => {
  it('uses the spec defaults: 25 MB / 15 m / 5 m / allow-list', () => {
    const cfg = loadStorageConfig({});
    expect(cfg.maxFileSize).toBe(25 * 1024 * 1024);
    expect(cfg.maxFileSize).toBe(DEFAULT_MAX_FILE_SIZE);
    expect(cfg.uploadTtlSec).toBe(15 * 60);
    expect(cfg.uploadTtlSec).toBe(DEFAULT_UPLOAD_TTL_SEC);
    expect(cfg.downloadTtlSec).toBe(5 * 60);
    expect(cfg.downloadTtlSec).toBe(DEFAULT_DOWNLOAD_TTL_SEC);
    expect(cfg.allowedContentTypes).toEqual(DEFAULT_ALLOWED_CONTENT_TYPES);
  });

  it('excludes executables from the default allow-list', () => {
    const cfg = loadStorageConfig({});
    expect(isAllowedContentType(cfg, 'application/x-msdownload')).toBe(false);
    expect(isAllowedContentType(cfg, 'application/x-sh')).toBe(false);
    expect(isAllowedContentType(cfg, 'image/png')).toBe(true);
    expect(isAllowedContentType(cfg, 'application/pdf')).toBe(true);
  });

  it('each env var overrides the default', () => {
    const cfg = loadStorageConfig({
      STORAGE_BUCKET: 'b',
      STORAGE_PREFIX: 'p',
      STORAGE_ENDPOINT: 'http://localhost:9000',
      STORAGE_REGION: 'eu-west-1',
      STORAGE_ACCESS_KEY_ID: 'ak',
      STORAGE_SECRET_ACCESS_KEY: 'sk',
      STORAGE_FORCE_PATH_STYLE: '1',
      STORAGE_UPLOAD_TTL_SEC: '60',
      STORAGE_DOWNLOAD_TTL_SEC: '30',
      STORAGE_MAX_FILE_SIZE: '1024',
      STORAGE_ALLOWED_CONTENT_TYPES: 'image/png, text/plain',
    });
    expect(cfg.bucket).toBe('b');
    expect(cfg.prefix).toBe('p');
    expect(cfg.endpoint).toBe('http://localhost:9000');
    expect(cfg.region).toBe('eu-west-1');
    expect(cfg.accessKeyId).toBe('ak');
    expect(cfg.secretAccessKey).toBe('sk');
    expect(cfg.forcePathStyle).toBe(true);
    expect(cfg.uploadTtlSec).toBe(60);
    expect(cfg.downloadTtlSec).toBe(30);
    expect(cfg.maxFileSize).toBe(1024);
    expect(cfg.allowedContentTypes).toEqual(['image/png', 'text/plain']);
  });

  it('fails closed on a malformed numeric env value', () => {
    expect(() => loadStorageConfig({ STORAGE_MAX_FILE_SIZE: 'not-a-number' })).toThrow();
    expect(() => loadStorageConfig({ STORAGE_UPLOAD_TTL_SEC: '-5' })).toThrow();
    expect(() => loadStorageConfig({ STORAGE_DOWNLOAD_TTL_SEC: '0' })).toThrow();
  });
});
