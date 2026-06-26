import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { TransportRegistry, UnsupportedChannelTransport } from '@repo/notifications';
import type { Pool } from '@repo/novaflow-database';
import { systemClock } from '@repo/novaflow-shared-kernel';

import { startWorkspaceJob } from '../shared/workspace-job';
import { NOTIFICATION_REPO, NOVAFLOW_POOL } from '../workspace.tokens';
import { InAppTransport } from './in-app-transport';
import type { PgNotificationRepository } from './notification.repository';
import { NotificationWorker, type RunResult } from './notification.worker';

/**
 * Notification delivery worker (051 T032/T033), ported from the Fastify sync-server's interval poller.
 * Drains DUE notifications through the TransportRegistry: in_app marks the inbox node visible/sent; email
 * and push are modeled but queued (no adapter wired here — the Fastify build only registered EmailTransport
 * when an adapter was provided, else UnsupportedChannelTransport). Claim-keyed per (notification, channel)
 * so a retry never double-sends (INV-051-B) — hence multi-replica safe. Off unless WORKSPACE_JOBS_ENABLED=1;
 * tests call deliverOnce() directly.
 */
@Injectable()
export class NotificationDeliveryWorker implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;
  private readonly worker: NotificationWorker;

  constructor(
    @Inject(NOVAFLOW_POOL) pool: Pool,
    @Inject(NOTIFICATION_REPO) repo: PgNotificationRepository,
  ) {
    const registry = new TransportRegistry([
      new InAppTransport(repo, pool),
      new UnsupportedChannelTransport('email'),
      new UnsupportedChannelTransport('push'),
    ]);
    this.worker = new NotificationWorker({ repo, registry, clock: systemClock });
  }

  onModuleInit(): void {
    this.timer = startWorkspaceJob(() => this.deliverOnce(), 5000);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Run one delivery pass across every workspace with due notifications. */
  async deliverOnce(): Promise<RunResult> {
    return this.worker.runOnce();
  }
}
