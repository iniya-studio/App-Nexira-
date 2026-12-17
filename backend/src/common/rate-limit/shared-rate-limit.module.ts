import { Global, Module } from '@nestjs/common';
import { SharedRateLimitCleanupWorker } from './shared-rate-limit-cleanup.worker';
import { SharedRateLimitService } from './shared-rate-limit.service';

@Global()
@Module({
  providers: [SharedRateLimitService, SharedRateLimitCleanupWorker],
  exports: [SharedRateLimitService],
})
export class SharedRateLimitModule {}
