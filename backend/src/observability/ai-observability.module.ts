import { Global, Module } from '@nestjs/common';
import { AiMetricsController } from './ai-metrics.controller';
import { AiOperationalMetricsService } from './ai-operational-metrics.service';

@Global()
@Module({
  controllers: [AiMetricsController],
  providers: [AiOperationalMetricsService],
  exports: [AiOperationalMetricsService],
})
export class AiObservabilityModule {}
