import { Module } from '@nestjs/common';

import { LocalesController } from './presentation/locales.controller';

@Module({ controllers: [LocalesController] })
export class I18nModule {}
