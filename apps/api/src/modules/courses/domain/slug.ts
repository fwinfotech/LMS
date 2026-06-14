import { ValidationFailedError } from '@repo/shared-kernel';

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX = 80;

/** Normalize arbitrary text into a url-safe slug fragment (lowercase, hyphen-separated). */
export const slugify = (raw: string): string =>
  raw
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX) || 'course';

/** A course's human-readable address, unique within its organization (FR-002). */
export class CourseSlug {
  private constructor(readonly value: string) {}

  /** Validate an explicitly-supplied slug (owner-chosen). */
  static create(raw: string): CourseSlug {
    const value = slugify(raw);
    if (!SLUG_RE.test(value) || value.length > MAX) {
      throw new ValidationFailedError('Invalid course address', [
        { field: 'slug', message: 'expected lowercase letters, digits and hyphens' },
      ]);
    }
    return new CourseSlug(value);
  }

  /** Derive a (valid) slug from a title; collision resolution is the repository's job. */
  static fromTitle(title: string): CourseSlug {
    return new CourseSlug(slugify(title));
  }
}
