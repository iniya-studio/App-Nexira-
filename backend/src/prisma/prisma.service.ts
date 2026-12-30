import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

const CONNECTION_ERROR_CODES = new Set([
  'P1001',
  'P1002',
  'P1017',
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EPIPE',
]);

export function isPrismaConnectionError(error: unknown): boolean {
  let current: unknown = error;
  const visited = new Set<unknown>();

  while (current && typeof current === 'object' && !visited.has(current)) {
    visited.add(current);
    const candidate = current as { code?: unknown; message?: unknown; cause?: unknown };
    if (typeof candidate.code === 'string' && CONNECTION_ERROR_CODES.has(candidate.code)) {
      return true;
    }
    if (typeof candidate.message === 'string' &&
        /server has closed the connection|connection terminated unexpectedly|connection reset by peer|connection refused|can't reach database server/i.test(candidate.message)) {
      return true;
    }
    current = candidate.cause;
  }

  return false;
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  private connectionRecovery?: Promise<void>;

  async recoverConnection(): Promise<void> {
    if (!this.connectionRecovery) {
      this.connectionRecovery = (async () => {
        await this.$disconnect();
        await this.$connect();
      })().finally(() => {
        this.connectionRecovery = undefined;
      });
    }

    await this.connectionRecovery;
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
