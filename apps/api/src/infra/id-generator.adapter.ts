import { Injectable } from '@nestjs/common';
import type { IdGenerator } from '@repo/shared-kernel';
import { v7 as uuidv7 } from 'uuid';

/** Time-ordered UUID v7 ids (index-friendly, Art. IX). */
@Injectable()
export class UuidGenerator implements IdGenerator {
  uuid(): string {
    return uuidv7();
  }
}
