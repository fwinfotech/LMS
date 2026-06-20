import { describe, expect, it } from 'vitest';

import { AnnouncementForbiddenError, RequiredCategoryNotMutableError } from './errors';

describe('033 typed errors → HTTP kind/code', () => {
  it('RequiredCategoryNotMutableError is a 409 conflict with a stable code', () => {
    const e = new RequiredCategoryNotMutableError('announcements');
    expect(e.kind).toBe('conflict');
    expect(e.code).toBe('NOTIFICATION_REQUIRED_CATEGORY_NOT_MUTABLE');
    expect(e.message).toContain('announcements');
  });

  it('AnnouncementForbiddenError is a 403 forbidden with a stable code', () => {
    const e = new AnnouncementForbiddenError();
    expect(e.kind).toBe('forbidden');
    expect(e.code).toBe('NOTIFICATION_ANNOUNCEMENT_FORBIDDEN');
  });
});
