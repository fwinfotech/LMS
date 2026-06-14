import { describe, expect, it } from 'vitest';

import { ValidationFailedError } from './errors';
import { Locale, TimezoneId } from './locale';

describe('Locale', () => {
  it('accepts language tags and exposes the base language', () => {
    expect(Locale.create('en').value).toBe('en');
    expect(Locale.create('en-IN').language).toBe('en');
  });
  it('rejects malformed tags', () => {
    expect(() => Locale.create('english')).toThrow(ValidationFailedError);
  });
});

describe('TimezoneId', () => {
  it('accepts valid IANA zones', () => {
    expect(TimezoneId.create('Asia/Kolkata').value).toBe('Asia/Kolkata');
  });
  it('rejects invalid zones', () => {
    expect(() => TimezoneId.create('Mars/Phobos')).toThrow(ValidationFailedError);
  });
});
