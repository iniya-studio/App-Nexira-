import { Module } from '@nestjs/common';
import { SessionController } from './session.controller';
import { SessionService } from './session.service';
import { SharedRateLimitService } from '../../common/rate-limit/shared-rate-limit.service';

@Module({
  controllers: [SessionController],
  providers: [SessionService, SharedRateLimitService],
  exports: [SessionService],
})
export class SessionModule {}
