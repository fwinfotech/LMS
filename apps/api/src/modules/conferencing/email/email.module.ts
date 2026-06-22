import { Global, Module } from '@nestjs/common';

import { DevMailboxAdapter } from './dev-mailbox.adapter';
import { DevMailboxController } from './dev-mailbox.controller';
import { EMAIL_PORT } from './email.port';
import { SmtpAdapter } from './smtp.adapter';

/**
 * T019 — EmailModule (research R11). `EMAIL_TRANSPORT=dev` (default) binds
 * the in-memory DevMailboxAdapter; `smtp` binds the no-live-send stub.
 * The /dev/mailbox inspector is registered only in development.
 */
@Global()
@Module({
  controllers: process.env['NODE_ENV'] === 'development' ? [DevMailboxController] : [],
  providers: [
    DevMailboxAdapter,
    SmtpAdapter,
    {
      provide: EMAIL_PORT,
      inject: [DevMailboxAdapter, SmtpAdapter],
      useFactory: (dev: DevMailboxAdapter, smtp: SmtpAdapter) =>
        process.env['EMAIL_TRANSPORT'] === 'smtp' ? smtp : dev,
    },
  ],
  exports: [EMAIL_PORT, DevMailboxAdapter],
})
export class EmailModule {}
