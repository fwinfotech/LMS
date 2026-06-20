import { Global, Module } from '@nestjs/common';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { DevOutboxAdapter } from './dev-outbox.adapter.js';
import { DevOutboxController } from './dev-outbox.controller.js';
import { MESSAGING_PORT } from './messaging.port.js';
import { ProviderStubAdapter } from './provider-stub.adapter.js';

/**
 * Feature 025 — MessagingModule (the EmailModule analogue for SMS/WhatsApp).
 * `MESSAGING_TRANSPORT=dev` (default) binds the in-memory no-live-send DevOutboxAdapter;
 * `twilio`/`gupshup` bind the no-live-send ProviderStubAdapter. The /dev/outbox inspector
 * is registered only in development.
 *
 * @Global + a LEAF: it depends ONLY on PRISMA-free primitives (API_ENV + Logger) and NEVER
 * imports NotificationsModule, so the import graph (notifications → messaging) stays acyclic.
 */
@Global()
@Module({
  controllers:
    process.env['NODE_ENV'] === 'development' ? [DevOutboxController] : [],
  providers: [
    DevOutboxAdapter,
    ProviderStubAdapter,
    {
      provide: MESSAGING_PORT,
      inject: [API_ENV, DevOutboxAdapter, ProviderStubAdapter],
      useFactory: (
        env: ApiEnv,
        dev: DevOutboxAdapter,
        stub: ProviderStubAdapter,
      ) => (env.messagingTransport === 'dev' ? dev : stub),
    },
  ],
  exports: [MESSAGING_PORT, DevOutboxAdapter],
})
export class MessagingModule {}
