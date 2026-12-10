import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

const CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class MatchRateLimitCleanupWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MatchRateLimitCleanupWorker.name);
  private timer?: ReturnType<typeof setInterval>;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    void this.poll();
    this.timer = setInterval(() => void this.poll(), CLEANUP_INTERVAL_MS);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async runOnce(): Promise<number> {
    return this.prisma.$executeRaw`
      DELETE FROM "MatchRateLimit"
      WHERE "updatedAt" < clock_timestamp() - INTERVAL '7 days'
    `;
  }

  private async poll(): Promise<void> {
    try {
      await this.runOnce();
    } catch (error) {
      this.logger.error(
        'Match rate-limit cleanup failed',
        error instanceof Error ? error.message : 'Unknown error',
      );
    }
  }
}
