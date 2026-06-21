import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { AccountEraser } from './account-eraser.js';
import { AccountsController } from './accounts.controller.js';
import { AccountsService } from './accounts.service.js';

/** T027/T090/T103 — `/me` self-service surface. Feature 020 — registers the ACCOUNT
 *  SubjectEraser (self-registers into the @Global SubjectErasureRegistry at init). */
@Module({
  imports: [AuthModule],
  controllers: [AccountsController],
  providers: [AccountsService, AccountEraser],
})
export class AccountsModule {}
