import type { Enrollment, EnrollmentSnapshot } from './enrollment';

export interface EnrollmentRepository {
  create(enrollment: Enrollment): Promise<void>;
  save(enrollment: Enrollment): Promise<void>;
  findById(tenantId: string, id: string): Promise<Enrollment | null>;
  findByLearnerCourse(
    tenantId: string,
    courseId: string,
    learnerId: string,
  ): Promise<Enrollment | null>;
  listByLearner(tenantId: string, learnerId: string): Promise<EnrollmentSnapshot[]>;
  isActive(tenantId: string, courseId: string, learnerId: string): Promise<boolean>;
}

/** Minimal course read used at enroll time (a learner may only enroll in a published course). */
export interface CourseLookupPort {
  isPublished(tenantId: string, courseId: string): Promise<boolean>;
}
