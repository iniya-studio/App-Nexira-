import { MatchStatus, ParticipantStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { MatchFinalizationWorker } from './match-finalization.worker';

describe('MatchFinalizationWorker', () => {
  it('uses the PostgreSQL clock for the authoritative completedAt timestamp', async () => {
    const databaseNow = new Date('2026-12-10T12:34:56.789Z');
    const tx = {
      $queryRawUnsafe: jest.fn().mockResolvedValue([{ id: 'match-1', roundsTarget: 1 }]),
      $queryRaw: jest.fn().mockResolvedValue([{ now: databaseNow }]),
      match: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'match-1',
          status: MatchStatus.ACTIVE,
          currentRound: 1,
          roundsTarget: 1,
          participants: [
            { id: 'participant-1', score: 100, status: ParticipantStatus.ACTIVE },
            { id: 'participant-2', score: 80, status: ParticipantStatus.ACTIVE },
          ],
          rounds: [{ roundNumber: 1, completedAt: databaseNow, voidedAt: null }],
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      matchParticipant: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
      matchResult: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: typeof tx) => unknown) => callback(tx)),
    } as unknown as PrismaService;
    const settlement = { settleCompletedMatch: jest.fn().mockResolvedValue(undefined) };
    const worker = new MatchFinalizationWorker(prisma, settlement as never);

    await expect(worker.runOnce()).resolves.toBe(true);
    expect(tx.matchParticipant.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: { status: ParticipantStatus.COMPLETED, finishedAt: databaseNow },
    }));
    expect(tx.match.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: { status: MatchStatus.COMPLETED, completedAt: databaseNow },
    }));
    expect(tx.matchResult.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ completedAt: databaseNow }),
    }));
    expect(settlement.settleCompletedMatch).toHaveBeenCalledWith(tx, 'match-1');
  });
});
