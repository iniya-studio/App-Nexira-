import { QuickBattleWeeklyEventStatus } from '@prisma/client';
import { QUICK_BATTLE_SCORING_POLICY_VERSION } from './quick-battle-scoring.policy';
import { PrismaService } from '../../prisma/prisma.service';
import { QuickBattleWeeklyIngestionWorker } from './quick-battle-weekly-ingestion.worker';
import { QuickBattleWeeklyEventClosureWorker } from './quick-battle-weekly-event-closure.worker';

describe('QuickBattleWeeklyEventClosureWorker', () => {
  const endAt = new Date('2027-01-04T00:00:00.000Z');
  const now = new Date('2027-01-04T00:00:02.000Z');
  const event = {
    id: 'event-1',
    startAt: new Date('2026-12-28T00:00:00.000Z'),
    endAt,
    status: QuickBattleWeeklyEventStatus.OPEN,
    closingStartedAt: null,
    closedAt: null,
  };

  function setup(options?: {
    currentEvent?: typeof event | null;
    awaitingFinalization?: { id: string } | null;
    awaitingIngestion?: { id: string } | null;
    entries?: Array<{
      userId: string;
      bestMatchId: string;
      totalPoints: number;
      correctAnswers: number;
      totalElapsedMs: number;
      completedAt: Date;
    }>;
  }) {
    const currentEvent = options?.currentEvent === undefined ? event : options.currentEvent;
    const tx = {
      $queryRawUnsafe: jest.fn().mockResolvedValue([{ now }]),
      quickBattleWeeklyEvent: {
        findUnique: jest.fn().mockResolvedValue(currentEvent),
        update: jest.fn().mockResolvedValue({ ...event, status: QuickBattleWeeklyEventStatus.CLOSING }),
      },
      quickBattleMatch: {
        findFirst: jest.fn()
          .mockResolvedValueOnce(options?.awaitingFinalization ?? null)
          .mockResolvedValueOnce(options?.awaitingIngestion ?? null),
      },
      quickBattleWeeklySnapshot: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'snapshot-1' }),
      },
      quickBattleWeeklyEntry: {
        findMany: jest.fn().mockResolvedValue(options?.entries ?? []),
      },
    };
    const prisma = {
      $queryRawUnsafe: jest.fn().mockResolvedValue([{ now }]),
      quickBattleWeeklyEvent: {
        findFirst: jest.fn().mockResolvedValue({ id: event.id }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      $transaction: jest.fn(async (callback: (client: typeof tx) => unknown) => callback(tx)),
    } as unknown as PrismaService;
    const ingestion = { runOnce: jest.fn().mockResolvedValue(true) } as unknown as QuickBattleWeeklyIngestionWorker;
    return { worker: new QuickBattleWeeklyEventClosureWorker(prisma, ingestion), prisma, tx, ingestion };
  }

  it('moves an expired event to CLOSING and waits for an eligible result still being finalized', async () => {
    const { worker, tx, ingestion } = setup({ awaitingFinalization: { id: 'match-pending' } });
    await expect(worker.runOnce()).resolves.toBe(true);
    expect(tx.quickBattleWeeklyEvent.update).toHaveBeenCalledWith({
      where: { id: event.id },
      data: {
        status: QuickBattleWeeklyEventStatus.CLOSING,
        closingStartedAt: now,
      },
    });
    expect(tx.quickBattleWeeklySnapshot.create).not.toHaveBeenCalled();
    expect(ingestion.runOnce).not.toHaveBeenCalled();
  });

  it('routes an unsupported scoring-policy match to ingestion even when it has no result', async () => {
    const { worker, tx, ingestion } = setup({ awaitingIngestion: { id: 'legacy-policy-match' } });
    await expect(worker.runOnce()).resolves.toBe(true);

    const [finalizationQuery, ingestionQuery] = tx.quickBattleMatch.findFirst.mock.calls;
    expect(finalizationQuery[0].where).toEqual(expect.objectContaining({
      scoringPolicyVersion: QUICK_BATTLE_SCORING_POLICY_VERSION,
      result: { is: null },
    }));
    expect(ingestionQuery[0].where.OR).toEqual([
      { scoringPolicyVersion: { not: QUICK_BATTLE_SCORING_POLICY_VERSION } },
      { result: { isNot: null } },
    ]);
    expect(ingestion.runOnce).toHaveBeenCalledWith('legacy-policy-match');
    expect(tx.quickBattleWeeklySnapshot.create).not.toHaveBeenCalled();
  });

  it('routes a finalized but unprocessed eligible match through the existing ingestion worker before closure', async () => {
    const { worker, tx, ingestion } = setup({ awaitingIngestion: { id: 'match-ready' } });
    await expect(worker.runOnce()).resolves.toBe(true);
    expect(ingestion.runOnce).toHaveBeenCalledWith('match-ready');
    expect(tx.quickBattleWeeklySnapshot.create).not.toHaveBeenCalled();
  });

  it('creates competition-rank standings and includes every podium tie as a winner', async () => {
    const at = new Date('2027-01-03T12:00:00.000Z');
    const entries = [
      { userId: 'user-a', bestMatchId: 'match-a', totalPoints: 1000, correctAnswers: 8, totalElapsedMs: 12000, completedAt: at },
      { userId: 'user-b', bestMatchId: 'match-b', totalPoints: 1000, correctAnswers: 8, totalElapsedMs: 12000, completedAt: at },
      { userId: 'user-c', bestMatchId: 'match-c', totalPoints: 900, correctAnswers: 7, totalElapsedMs: 13000, completedAt: at },
      { userId: 'user-d', bestMatchId: 'match-d', totalPoints: 900, correctAnswers: 7, totalElapsedMs: 13000, completedAt: at },
      { userId: 'user-e', bestMatchId: 'match-e', totalPoints: 800, correctAnswers: 6, totalElapsedMs: 14000, completedAt: at },
    ];
    const { worker, tx } = setup({ entries });
    await expect(worker.runOnce()).resolves.toBe(true);

    const snapshot = tx.quickBattleWeeklySnapshot.create.mock.calls[0][0].data;
    expect(snapshot.entryCount).toBe(5);
    expect(snapshot.standings.map((row: { rank: number }) => row.rank)).toEqual([1, 1, 3, 3, 5]);
    expect(snapshot.winnerUserIds).toEqual(['user-a', 'user-b', 'user-c', 'user-d']);
    expect(tx.quickBattleWeeklyEvent.update).toHaveBeenLastCalledWith({
      where: { id: event.id },
      data: {
        status: QuickBattleWeeklyEventStatus.CLOSED,
        closedAt: now,
      },
    });
  });

  it('does not close while a finalized eligible match remains unprocessed', async () => {
    const { worker, tx, ingestion } = setup({ awaitingIngestion: { id: 'match-invalid' } });
    (ingestion.runOnce as jest.Mock).mockResolvedValue(false);
    await expect(worker.runOnce()).resolves.toBe(true);
    expect(tx.quickBattleWeeklySnapshot.create).not.toHaveBeenCalled();
  });

  it('retries a transient ingestion failure before allowing the weekly snapshot to close', async () => {
    const { worker, tx, ingestion } = setup();
    tx.quickBattleMatch.findFirst.mockReset()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'match-transient' })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'match-transient' });
    (ingestion.runOnce as jest.Mock)
      .mockRejectedValueOnce(new Error('temporary ingestion database failure'))
      .mockResolvedValueOnce(true);

    await expect(worker.runOnce()).rejects.toThrow('temporary ingestion database failure');
    expect(tx.quickBattleWeeklySnapshot.create).not.toHaveBeenCalled();

    await expect(worker.runOnce()).resolves.toBe(true);
    expect(ingestion.runOnce).toHaveBeenCalledTimes(2);
    expect(ingestion.runOnce).toHaveBeenNthCalledWith(2, 'match-transient');
    expect(tx.quickBattleWeeklySnapshot.create).not.toHaveBeenCalled();

    await expect(worker.runOnce()).resolves.toBe(true);
    expect(tx.quickBattleWeeklySnapshot.create).toHaveBeenCalledTimes(1);
  });

  it('continues processing later due events when an earlier event remains CLOSING', async () => {
    const { worker, prisma } = setup();
    (prisma.quickBattleWeeklyEvent.findMany as jest.Mock).mockResolvedValue([
      { id: 'event-blocked' },
      { id: 'event-ready' },
    ]);
    const runOnce = jest.spyOn(worker, 'runOnce')
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    await (worker as unknown as { poll: () => Promise<void> }).poll();

    expect(runOnce).toHaveBeenNthCalledWith(1, 'event-blocked');
    expect(runOnce).toHaveBeenNthCalledWith(2, 'event-ready');
  });

  it('continues the poll batch after one due event throws', async () => {
    const { worker, prisma } = setup();
    (prisma.quickBattleWeeklyEvent.findMany as jest.Mock).mockResolvedValue([
      { id: 'event-error' },
      { id: 'event-ready' },
    ]);
    const runOnce = jest.spyOn(worker, 'runOnce')
      .mockRejectedValueOnce(new Error('event-specific failure'))
      .mockResolvedValueOnce(true);

    await (worker as unknown as { poll: () => Promise<void> }).poll();

    expect(runOnce).toHaveBeenNthCalledWith(1, 'event-error');
    expect(runOnce).toHaveBeenNthCalledWith(2, 'event-ready');
  });

  it('recovers on the next poll after a transient database clock failure', async () => {
    const { worker, prisma } = setup();
    (prisma.$queryRawUnsafe as jest.Mock)
      .mockRejectedValueOnce(new Error('temporary database connection failure'))
      .mockResolvedValueOnce([{ now }]);
    (prisma.quickBattleWeeklyEvent.findMany as jest.Mock).mockResolvedValue([{ id: event.id }]);
    const runOnce = jest.spyOn(worker, 'runOnce').mockResolvedValue(true);
    const poll = (worker as unknown as { poll: () => Promise<void> }).poll.bind(worker);

    await poll();
    expect(runOnce).not.toHaveBeenCalled();

    await poll();
    expect(runOnce).toHaveBeenCalledTimes(1);
    expect(runOnce).toHaveBeenCalledWith(event.id);
  });

  it('does nothing when no expired OPEN or CLOSING event exists', async () => {
    const { worker, prisma } = setup();
    (prisma.quickBattleWeeklyEvent.findFirst as jest.Mock).mockResolvedValue(null);
    await expect(worker.runOnce()).resolves.toBe(false);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
