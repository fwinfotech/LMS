import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';

import { Public } from '../common/decorators/public.decorator';

// NOTE: @ApiProperty types are declared explicitly. The dev runner (tsx) uses
// esbuild, which does not emit decorator metadata, so swagger cannot infer
// property types from `design:type` there — explicit types keep
// `pnpm --filter @repo/conferencing-api openapi:emit` working in every environment.
export class HealthResponseDto {
  @ApiProperty({ type: 'string', enum: ['ok'], example: 'ok' })
  status!: 'ok';

  @ApiProperty({
    type: 'string',
    format: 'date-time',
    example: '2026-06-11T00:00:00.000Z',
    description: 'Server time when the health check ran (ISO 8601)',
  })
  time!: string;
}

@ApiTags('health')
@Controller('conferencing/health')
export class HealthController {
  @Public()
  @Get()
  @ApiOperation({ summary: 'Liveness probe' })
  @ApiOkResponse({ type: HealthResponseDto, description: 'Service is healthy' })
  getHealth(): HealthResponseDto {
    return { status: 'ok', time: new Date().toISOString() };
  }
}
