import { ValidationFailedError } from '@repo/shared-kernel';

const MB = 1024 * 1024;

/** Allow-list of upload types → per-type max size (FR-004). [NEEDS CLARIFICATION resolved with sane defaults.] */
export const ALLOWED_TYPES: Readonly<Record<string, number>> = {
  'image/png': 20 * MB,
  'image/jpeg': 20 * MB,
  'image/webp': 20 * MB,
  'application/pdf': 100 * MB,
  'video/mp4': 2000 * MB,
  'video/webm': 2000 * MB,
  'audio/mpeg': 200 * MB,
  'text/plain': 5 * MB,
};

export const validateUpload = (declaredType: string, sizeBytes: number): void => {
  const max = ALLOWED_TYPES[declaredType];
  if (max === undefined) {
    throw new ValidationFailedError(`Unsupported file type "${declaredType}"`, [
      { field: 'contentType', message: 'not in the allow-list' },
    ]);
  }
  if (!Number.isInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > max) {
    throw new ValidationFailedError('File size out of range', [
      { field: 'sizeBytes', message: `must be 1..${max} bytes for ${declaredType}` },
    ]);
  }
};
