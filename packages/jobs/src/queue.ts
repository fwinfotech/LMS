import { Queue, type RedisOptions, Worker } from 'bullmq';

import { DEFAULT_BACKOFF } from './backoff';
import type { JobOptions, JobQueuePort } from './ports';

const QUEUE_PREFIX = 'lumen:q';

const connectionFromUrl = (url: string): RedisOptions => {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    ...(u.password ? { password: u.password } : {}),
    maxRetriesPerRequest: null, // required by BullMQ workers
  };
};

/** BullMQ-backed job queue (Art. VII). Single shared Redis; per-queue DLQ via failed-state retention. */
export class BullJobQueue implements JobQueuePort {
  private readonly queues = new Map<string, Queue>();
  constructor(private readonly connection: RedisOptions) {}

  static fromUrl(redisUrl: string): BullJobQueue {
    return new BullJobQueue(connectionFromUrl(redisUrl));
  }

  private queue(name: string): Queue {
    let q = this.queues.get(name);
    if (!q) {
      q = new Queue(name, { connection: this.connection, prefix: QUEUE_PREFIX });
      this.queues.set(name, q);
    }
    return q;
  }

  async enqueue<T>(queue: string, name: string, data: T, opts: JobOptions = {}): Promise<void> {
    await this.queue(queue).add(name, data, {
      attempts: opts.attempts ?? DEFAULT_BACKOFF.maxAttempts,
      backoff: { type: 'exponential', delay: DEFAULT_BACKOFF.baseDelayMs },
      removeOnComplete: true,
      removeOnFail: false, // keep failed jobs as the DLQ; never auto-purge
      ...(opts.delayMs !== undefined ? { delay: opts.delayMs } : {}),
    });
  }

  async close(): Promise<void> {
    await Promise.all([...this.queues.values()].map((q) => q.close()));
  }
}

/** Create a BullMQ worker bound to the single shared Redis (BullMQ owns the ioredis connection). */
export const createWorker = <T>(
  name: string,
  redisUrl: string,
  processor: (data: T) => Promise<void>,
): Worker => {
  return new Worker<T>(
    name,
    async (job) => {
      await processor(job.data);
    },
    { connection: connectionFromUrl(redisUrl), prefix: QUEUE_PREFIX },
  );
};
