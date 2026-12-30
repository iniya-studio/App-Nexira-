import { PrismaService } from '../../prisma/prisma.service';
import { AiOperationalMetricsService } from '../../observability/ai-operational-metrics.service';
import { QuickBattleResultFinalizationWorker } from './quick-battle-result-finalization.worker';
import { QuickBattleWeeklyIngestionWorker } from './quick-battle-weekly-ingestion.worker';
import { QuickBattleWeeklyEventClosureWorker } from './quick-battle-weekly-event-closure.worker';

describe('Quick Battle worker PostgreSQL connection recovery', () => {
  const adminPrisma = new PrismaService();
  const connectionUrl = new URL(process.env.DATABASE_URL as string);
  connectionUrl.searchParams.set('connection_limit', '1');
  const workerPrisma = new PrismaService({
    datasources: { db: { url: connectionUrl.toString() } },
  });

  beforeAll(async () => {
    await adminPrisma.$connect();
    await workerPrisma.$connect();
  });

  afterAll(async () => {
    await workerPrisma.$disconnect();
    await adminPrisma.$disconnect();
  });

  function createMetrics() {
    return {
      markWorkerPoll: jest.fn(),
      recordWorkerPollError: jest.fn(),
      recordLifecycleEvent: jest.fn(),
    } as unknown as AiOperationalMetricsService;
  }

  async function terminateWorkerPoolConnection(): Promise<void> {
    // The worker client is deliberately limited to one connection so the
    // backend PID observed here is the idle connection its next poll must use.
    const sessions = await workerPrisma.$queryRaw<Array<{ pid: number }>>`
      SELECT pg_backend_pid() AS pid
    `;
    const pid = sessions[0]?.pid;
    if (!Number.isInteger(pid)) {
      throw new Error('Could not identify the dedicated Quick Battle worker PostgreSQL session');
    }

    const terminated = await adminPrisma.$queryRaw<Array<{ terminated: boolean }>>`
      SELECT pg_terminate_backend(CAST(${pid} AS integer)) AS terminated
    `;
    if (terminated[0]?.terminated !== true) {
      throw new Error('PostgreSQL did not terminate the dedicated Quick Battle worker session');
    }
  }

  async function verifyNextPollRecovers(worker: object, metrics: ReturnType<typeof createMetrics>): Promise<void> {
    const poll = (worker as { poll: () => Promise<void> }).poll.bind(worker);
    await poll();
    const errorsAfterFirstPoll = (metrics.recordWorkerPollError as jest.Mock).mock.calls.length;

    // Whether Prisma surfaces the terminated idle socket on the first attempt
    // or transparently replaces it, a subsequent scheduled poll must remain live.
    await poll();
    expect(metrics.markWorkerPoll).toHaveBeenCalledTimes(2);
    expect(metrics.recordWorkerPollError).toHaveBeenCalledTimes(errorsAfterFirstPoll);
    const health = await workerPrisma.$queryRaw<Array<{ value: number }>>`
      SELECT 1 AS value
    `;
    expect(health[0]?.value).toBe(1);
  }

  it('recovers the Result Finalizer poll after PostgreSQL terminates its pooled connection', async () => {
    const metrics = createMetrics();
    const worker = new QuickBattleResultFinalizationWorker(
      workerPrisma as unknown as PrismaService,
      undefined,
      metrics,
    );

    await terminateWorkerPoolConnection();
    await verifyNextPollRecovers(worker, metrics);
  }, 20_000);

  it('recovers the Weekly Ingestion poll after PostgreSQL terminates its pooled connection', async () => {
    const metrics = createMetrics();
    const worker = new QuickBattleWeeklyIngestionWorker(
      workerPrisma as unknown as PrismaService,
      metrics,
    );
    // Exercise the real poll/recovery path without consuming or mutating a
    // potentially eligible match from the shared integration database.
    jest.spyOn(worker, 'runOnce').mockImplementation(async () => {
      await workerPrisma.$queryRaw<Array<{ value: number }>>`SELECT 1 AS value`;
      return false;
    });

    await terminateWorkerPoolConnection();
    await verifyNextPollRecovers(worker, metrics);
  }, 20_000);

  it('recovers the Weekly Event Closure poll after PostgreSQL terminates its pooled connection', async () => {
    const metrics = createMetrics();
    const ingestion = new QuickBattleWeeklyIngestionWorker(workerPrisma as unknown as PrismaService);
    const worker = new QuickBattleWeeklyEventClosureWorker(
      workerPrisma as unknown as PrismaService,
      ingestion,
      metrics,
    );

    await terminateWorkerPoolConnection();
    await verifyNextPollRecovers(worker, metrics);
  }, 20_000);
});
