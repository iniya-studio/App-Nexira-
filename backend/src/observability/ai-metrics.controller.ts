import { Controller, Get, Headers, Header, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { AiOperationalMetricsService } from './ai-operational-metrics.service';

@Controller()
export class AiMetricsController {
  constructor(private readonly metrics: AiOperationalMetricsService) {}

  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  metricsEndpoint(@Headers('authorization') authorization?: string): string {
    const expected = process.env.METRICS_BEARER_TOKEN;
    const supplied = authorization?.startsWith('Bearer ')
      ? authorization.slice('Bearer '.length)
      : '';
    if (!expected || !supplied) throw new UnauthorizedException();
    const expectedBuffer = Buffer.from(expected);
    const suppliedBuffer = Buffer.from(supplied);
    if (expectedBuffer.length !== suppliedBuffer.length || !timingSafeEqual(expectedBuffer, suppliedBuffer)) {
      throw new UnauthorizedException();
    }
    return this.metrics.renderPrometheus();
  }
}
