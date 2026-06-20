import { describe, expect, it } from 'vitest';

import { mapAnnouncement, mapEvent, mapReminder } from './event-mapping';

describe('033 event → notification mapping (pure)', () => {
  it('maps LearnerEnrolled to the required enrollment_deadlines category', () => {
    const m = mapEvent('LearnerEnrolled', { learnerId: 'L1', courseId: 'C1' });
    expect(m).toEqual({
      recipientId: 'L1',
      category: 'enrollment_deadlines',
      type: 'enrollment.enrolled',
      vars: { courseId: 'C1' },
    });
  });

  it('maps GradeCalculated + CertificateIssued to certificates_grades (required)', () => {
    expect(mapEvent('GradeCalculated', { learnerId: 'L1', score: 9 })?.category).toBe(
      'certificates_grades',
    );
    expect(mapEvent('CertificateIssued', { learnerId: 'L1', certificateId: 'X' })?.category).toBe(
      'certificates_grades',
    );
  });

  it('maps BadgeAwarded to the OPTIONAL badges category', () => {
    const m = mapEvent('BadgeAwarded', { learnerId: 'L1', badge: 'streak' });
    expect(m?.category).toBe('badges');
    expect(m?.type).toBe('badge.awarded');
  });

  it('returns null for an unmapped or malformed event', () => {
    expect(mapEvent('Unknown', {})).toBeNull();
    expect(mapEvent('LearnerEnrolled', {})).toBeNull(); // no learnerId
  });

  it('announcement + reminder helpers carry the right (required) categories', () => {
    expect(mapAnnouncement('L1', { title: 'T', body: 'B', announcementId: 'A1' }).category).toBe(
      'announcements',
    );
    expect(mapReminder('L1', { assessmentId: 'A', dueAt: 'd', leadTime: 'h24' }).category).toBe(
      'enrollment_deadlines',
    );
  });
});
