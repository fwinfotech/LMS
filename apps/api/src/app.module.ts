import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';

import { CommonModule } from './common/common.module';
import { AppConfigService } from './config/app-config.service';
import { HealthModule } from './modules/health/health.module';
import { TenancyModule } from './modules/tenants/tenancy.module';
import { buildPinoOptions } from './observability/logger.config';

@Module({
  imports: [
    CommonModule,
    LoggerModule.forRootAsync({
      imports: [CommonModule],
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => buildPinoOptions(config.logLevel, config.logPretty),
    }),
    HealthModule,
    TenancyModule,
  ],
})
export class AppModule {}
