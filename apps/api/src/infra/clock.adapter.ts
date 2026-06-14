import { Injectable } from '@nestjs/common';
import type { Clock } from '@repo/shared-kernel';

@Injectable()
export class SystemClock implements Clock {
  now(): Date {
    return new Date();
  }
}
