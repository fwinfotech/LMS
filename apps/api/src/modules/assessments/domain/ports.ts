import type { Assessment, AssessmentSnapshot } from './assessment';

export interface AssessmentRepository {
  create(assessment: Assessment): Promise<void>;
  save(assessment: Assessment): Promise<void>;
  findById(tenantId: string, id: string): Promise<Assessment | null>;
  remove(tenantId: string, id: string, now: Date): Promise<void>;
  listByCourse(tenantId: string, courseId: string): Promise<AssessmentSnapshot[]>;
}
