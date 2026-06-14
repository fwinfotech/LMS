import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AVAILABLE_LOCALES } from '@repo/i18n';

/** Publishes the platform's available languages (FR-009) so every surface offers a consistent set. */
@ApiTags('i18n')
@Controller({ path: 'locales', version: '1' })
export class LocalesController {
  @Get()
  list() {
    return AVAILABLE_LOCALES;
  }
}
