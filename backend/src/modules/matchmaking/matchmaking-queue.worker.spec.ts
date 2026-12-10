import { PrismaService } from '../../prisma/prisma.service';
import { PrincipalType } from '@prisma/client';
import { MatchmakingService } from './matchmaking.service';
import { MatchmakingQueueWorker } from './matchmaking-queue.worker';

describe('MatchmakingQueueWorker', () => {
  const entries = [
    {
      userId: 'user-old',
      guestIdentityId: null,
      sessionId: 'session-old',
      category: 'general',
      subcategoryId: null,
      language: 'en',
      idempotencyKey: 'old-entry-key-0001',
    },
    {
      userId: null,
      guestIdentityId: 'guest-old',
      sessionId: 'session-guest',
      category: 'science',
      subcategoryId: 'physics',
      language: 'fa',
      idempotencyKey: 'guest-entry-key-01',
    },
  ];

  it('retries the oldest eligible entry in every active compatibility bucket', async () => {
    const transaction = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn()
        .mockResolvedValueOnce([{ lastCategory: null, lastSubcategoryId: null }])
        .mockResolvedValueOnce(entries),
    };
    const prisma = {
      $transaction: jest.fn((callback: (tx: typeof transaction) => unknown) => callback(transaction)),
    } as unknown as PrismaService;
    const matchmaking = {
      enqueue: jest.fn().mockResolvedValue({ status: 'WAITING' }),
    } as unknown as MatchmakingService;
    const worker = new MatchmakingQueueWorker(prisma, matchmaking);

    await expect(worker.runOnce()).resolves.toBe(true);

    expect(matchmaking.enqueue).toHaveBeenCalledTimes(2);
    expect(transaction.$queryRaw).toHaveBeenCalledTimes(2);
    expect(transaction.$executeRaw).toHaveBeenCalledTimes(2);
    expect(matchmaking.enqueue).toHaveBeenNthCalledWith(
      1,
      { principalType: PrincipalType.USER, principalId: 'user-old', sessionId: 'session-old' },
      {
        category: 'general',
        subcategoryId: undefined,
        language: 'en',
        idempotencyKey: 'old-entry-key-0001',
      },
    );
    expect(matchmaking.enqueue).toHaveBeenNthCalledWith(
      2,
      { principalType: PrincipalType.GUEST, principalId: 'guest-old', sessionId: 'session-guest' },
      {
        category: 'science',
        subcategoryId: 'physics',
        language: 'fa',
        idempotencyKey: 'guest-entry-key-01',
      },
    );
  });

  it('does not run when public 1v1 is disabled outside tests', async () => {
    const previousNodeEnv = process.env.NODE_ENV;
    const previousFlag = process.env.NEXIRA_PUBLIC_1V1_ENABLED;
    process.env.NODE_ENV = 'production';
    delete process.env.NEXIRA_PUBLIC_1V1_ENABLED;
    const prisma = { $transaction: jest.fn() } as unknown as PrismaService;
    const matchmaking = { enqueue: jest.fn() } as unknown as MatchmakingService;
    try {
      const worker = new MatchmakingQueueWorker(prisma, matchmaking);
      await expect(worker.runOnce()).resolves.toBe(false);
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(matchmaking.enqueue).not.toHaveBeenCalled();
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
      if (previousFlag === undefined) delete process.env.NEXIRA_PUBLIC_1V1_ENABLED;
      else process.env.NEXIRA_PUBLIC_1V1_ENABLED = previousFlag;
    }
  });
});
