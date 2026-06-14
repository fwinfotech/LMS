import { Injectable } from '@nestjs/common';

import type { CompletionPort, MediaAvailabilityPort } from '../domain/ports';

/** Until 013 ships, every referenced asset is treated as available. 013 replaces this with a real check. */
@Injectable()
export class AllAssetsAvailable implements MediaAvailabilityPort {
  async unavailable(): Promise<string[]> {
    return [];
  }
}

/** Until 016 ships, no completions are recorded — so a lesson with prerequisites stays locked. */
@Injectable()
export class NoCompletions implements CompletionPort {
  async completedLessonIds(): Promise<Set<string>> {
    return new Set<string>();
  }
}
