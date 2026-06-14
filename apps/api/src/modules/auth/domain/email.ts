import { ValidationFailedError, ValueObject } from '@repo/shared-kernel';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class EmailAddress extends ValueObject<{ value: string }> {
  static create(raw: string): EmailAddress {
    const value = raw.trim().toLowerCase();
    if (!EMAIL_RE.test(value)) {
      throw new ValidationFailedError('Invalid email address', [
        { field: 'email', message: 'invalid' },
      ]);
    }
    return new EmailAddress({ value });
  }
  get value(): string {
    return this.props.value;
  }
}

/** Minimum password strength policy (FR-006). */
export const assertPasswordStrength = (password: string): void => {
  const ok = password.length >= 10 && /[a-zA-Z]/.test(password) && /[0-9]/.test(password);
  if (!ok) {
    throw new ValidationFailedError('Weak password', [
      { field: 'password', message: 'at least 10 characters with letters and digits' },
    ]);
  }
};
