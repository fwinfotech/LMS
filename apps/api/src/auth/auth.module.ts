import { Module } from '@nestjs/common';
import { MfaModule } from '../mfa/mfa.module.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { BundledBreachListAdapter } from './breach/bundled-breach-list.adapter.js';
import { AuthGuard } from './guards/auth.guard.js';
import { LockoutService } from './lockout.service.js';
import { PASSWORD_BREACH_PORT } from './password-breach.port.js';
import { PasswordService } from './password.service.js';
import { SessionService } from './session.service.js';
import { SessionSweeper } from './session.sweeper.js';
import { TokenService } from './token.service.js';

/**
 * T024 — AuthModule: signup/verify/signin/MFA-challenge/refresh/signout,
 * password forgot/reset, token + session + lockout services, the global
 * AuthGuard, and the session sweeper (T105).
 */
@Module({
  imports: [MfaModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    TokenService,
    PasswordService,
    SessionService,
    LockoutService,
    SessionSweeper,
    AuthGuard,
    BundledBreachListAdapter,
    { provide: PASSWORD_BREACH_PORT, useExisting: BundledBreachListAdapter },
  ],
  exports: [
    AuthService,
    TokenService,
    PasswordService,
    SessionService,
    LockoutService,
    AuthGuard,
  ],
})
export class AuthModule {}
