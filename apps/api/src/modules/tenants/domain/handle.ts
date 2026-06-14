import { ValidationFailedError, ValueObject } from '@repo/shared-kernel';

const HANDLE_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;

/** A globally-unique, human-readable organization handle (Art. IV). */
export class Handle extends ValueObject<{ value: string }> {
  static create(raw: string): Handle {
    const value = raw.trim().toLowerCase();
    if (!HANDLE_RE.test(value)) {
      throw new ValidationFailedError('Invalid organization handle', [
        { field: 'handle', message: '3–40 chars: lowercase letters, digits, hyphens' },
      ]);
    }
    return new Handle({ value });
  }

  get value(): string {
    return this.props.value;
  }
}
