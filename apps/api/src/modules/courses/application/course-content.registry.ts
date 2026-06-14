import { Injectable } from '@nestjs/common';

/** Extra publish requirements contributed by content features (012 lessons), evaluated at publish. */
export interface CoursePublishContentCheck {
  /** Reasons the course's content is insufficient to publish ([] = ok). */
  unmetContent(tenantId: string, courseId: string): Promise<string[]>;
}

/**
 * Lets a downstream content feature extend the course publish rule without 011 depending on it (the
 * same inversion as 009's SubjectDataRegistry). 012 registers a checker at module init; default = none.
 */
@Injectable()
export class CourseContentRegistry {
  private check: CoursePublishContentCheck = { unmetContent: async () => [] };

  register(check: CoursePublishContentCheck): void {
    this.check = check;
  }

  get(): CoursePublishContentCheck {
    return this.check;
  }
}
