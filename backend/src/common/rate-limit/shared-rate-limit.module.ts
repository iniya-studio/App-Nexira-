import { Global, Module } from '@nestjs/common';
import { SharedRateLimitCleanupWorker } from './shared-rate-limit-cleanup.worker';
import { SharedRateLimitService } from './shared-rate-limit.service';
import { SocialRateLimitService } from './social-rate-limit.service';

@Global()
@Module({
  providers: [SharedRateLimitService, SharedRateLimitCleanupWorker, SocialRateLimitService],
  exports: [SharedRateLimitService, SocialRateLimitService],
})
export class SharedRateLimitModule {}
