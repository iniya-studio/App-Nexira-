import { Injectable } from '@nestjs/common';

type MetricsMode = '1vai' | 'quick_battle';
type MetricsComponent =
  | 'question_generator' | 'ai_opponent' | 'ai_judge'
  | 'qb_question_generator' | 'qb_round_publisher' | 'qb_answer_judge'
  | 'qb_round_finalizer' | 'qb_result_finalizer' | 'qb_weekly_ingestion'
  | 'qb_weekly_closure';
type ProviderComponent = 'question_generator' | 'ai_opponent' | 'ai_judge';
type Outcome = 'success' | 'error';
type LifecycleEvent = 'match_voided' | 'result_finalized' | 'round_completed' | 'weekly_match_ingested' | 'weekly_event_closed';
const PROVIDER_COMPONENTS: Record<MetricsMode, Array<'question_generator' | 'ai_opponent' | 'ai_judge'>> = {
  '1vai': ['question_generator', 'ai_opponent', 'ai_judge'],
  quick_battle: ['question_generator', 'ai_judge'],
};
const WORKER_COMPONENTS: Record<MetricsMode, MetricsComponent[]> = {
  '1vai': ['question_generator', 'ai_opponent', 'ai_judge'],
  quick_battle: [
    'qb_question_generator', 'qb_round_publisher', 'qb_answer_judge',
    'qb_round_finalizer', 'qb_result_finalizer', 'qb_weekly_ingestion', 'qb_weekly_closure',
  ],
};
const LIFECYCLE_EVENTS: LifecycleEvent[] = ['match_voided', 'result_finalized', 'round_completed', 'weekly_match_ingested', 'weekly_event_closed'];
const BUCKETS_SECONDS = [0.1, 0.25, 0.5, 1, 2, 5, 10, 20];

@Injectable()
export class AiOperationalMetricsService {
  private readonly providerCalls = new Map<string, number>();
  private readonly durationBuckets = new Map<string, number>();
  private readonly durationCount = new Map<string, number>();
  private readonly durationSum = new Map<string, number>();
  private readonly workerPollErrors = new Map<string, number>();
  private readonly lastPollSeconds = new Map<string, number>();
  private readonly lifecycleEvents = new Map<LifecycleEvent, number>();

  async trackProviderCall<T>(
    component: ProviderComponent,
    operation: () => Promise<T>,
    mode: MetricsMode = '1vai',
  ): Promise<T> {
    if (!PROVIDER_COMPONENTS[mode].includes(component)) {
      throw new Error('AI_PROVIDER_COMPONENT_NOT_ALLOWED_FOR_MODE');
    }
    const started = Date.now();
    let outcome: Outcome = 'success';
    try {
      return await operation();
    } catch (error) {
      outcome = 'error';
      throw error;
    } finally {
      const elapsed = Math.max(0, (Date.now() - started) / 1000);
      const key = `${mode}|${component}`;
      const callKey = `${key}|${outcome}`;
      this.providerCalls.set(callKey, (this.providerCalls.get(callKey) ?? 0) + 1);
      this.durationCount.set(key, (this.durationCount.get(key) ?? 0) + 1);
      this.durationSum.set(key, (this.durationSum.get(key) ?? 0) + elapsed);
      for (const bucket of BUCKETS_SECONDS) {
        if (elapsed <= bucket) {
          const bucketKey = `${key}|${bucket}`;
          this.durationBuckets.set(bucketKey, (this.durationBuckets.get(bucketKey) ?? 0) + 1);
        }
      }
      const infinityKey = `${key}|+Inf`;
      this.durationBuckets.set(infinityKey, (this.durationBuckets.get(infinityKey) ?? 0) + 1);
    }
  }

  markWorkerPoll(component: MetricsComponent, mode: MetricsMode = '1vai'): void {
    this.lastPollSeconds.set(`${mode}|${component}`, Date.now() / 1000);
  }

  recordWorkerPollError(component: MetricsComponent, mode: MetricsMode = '1vai'): void {
    const key = `${mode}|${component}`;
    this.workerPollErrors.set(key, (this.workerPollErrors.get(key) ?? 0) + 1);
  }

  recordLifecycleEvent(event: LifecycleEvent): void {
    this.lifecycleEvents.set(event, (this.lifecycleEvents.get(event) ?? 0) + 1);
  }

  renderPrometheus(): string {
    const lines = [
      '# HELP nexira_ai_provider_requests_total AI provider calls by mode, component and outcome.',
      '# TYPE nexira_ai_provider_requests_total counter',
    ];
    for (const mode of Object.keys(PROVIDER_COMPONENTS) as MetricsMode[]) {
      for (const component of PROVIDER_COMPONENTS[mode]) {
        for (const outcome of ['success', 'error'] as const) {
          lines.push(`nexira_ai_provider_requests_total{mode="${mode}",component="${component}",outcome="${outcome}"} ${this.providerCalls.get(`${mode}|${component}|${outcome}`) ?? 0}`);
        }
      }
    }
    lines.push(
      '# HELP nexira_ai_provider_request_duration_seconds AI provider request duration.',
      '# TYPE nexira_ai_provider_request_duration_seconds histogram',
    );
    for (const mode of Object.keys(PROVIDER_COMPONENTS) as MetricsMode[]) {
      for (const component of PROVIDER_COMPONENTS[mode]) {
        const key = `${mode}|${component}`;
        for (const bucket of BUCKETS_SECONDS) {
          lines.push(`nexira_ai_provider_request_duration_seconds_bucket{mode="${mode}",component="${component}",le="${bucket}"} ${this.durationBuckets.get(`${key}|${bucket}`) ?? 0}`);
        }
        lines.push(`nexira_ai_provider_request_duration_seconds_bucket{mode="${mode}",component="${component}",le="+Inf"} ${this.durationBuckets.get(`${key}|+Inf`) ?? 0}`);
        lines.push(`nexira_ai_provider_request_duration_seconds_sum{mode="${mode}",component="${component}"} ${this.durationSum.get(key) ?? 0}`);
        lines.push(`nexira_ai_provider_request_duration_seconds_count{mode="${mode}",component="${component}"} ${this.durationCount.get(key) ?? 0}`);
      }
    }
    lines.push(
      '# HELP nexira_ai_worker_last_poll_timestamp_seconds Unix timestamp of the most recent worker poll.',
      '# TYPE nexira_ai_worker_last_poll_timestamp_seconds gauge',
    );
    for (const mode of Object.keys(WORKER_COMPONENTS) as MetricsMode[]) {
      for (const component of WORKER_COMPONENTS[mode]) {
        lines.push(`nexira_ai_worker_last_poll_timestamp_seconds{mode="${mode}",component="${component}"} ${this.lastPollSeconds.get(`${mode}|${component}`) ?? 0}`);
      }
    }
    lines.push(
      '# HELP nexira_ai_worker_poll_errors_total Worker polling-loop errors.',
      '# TYPE nexira_ai_worker_poll_errors_total counter',
    );
    for (const mode of Object.keys(WORKER_COMPONENTS) as MetricsMode[]) {
      for (const component of WORKER_COMPONENTS[mode]) {
        lines.push(`nexira_ai_worker_poll_errors_total{mode="${mode}",component="${component}"} ${this.workerPollErrors.get(`${mode}|${component}`) ?? 0}`);
      }
    }
    lines.push(
      '# HELP nexira_quick_battle_lifecycle_events_total Quick Battle lifecycle events.',
      '# TYPE nexira_quick_battle_lifecycle_events_total counter',
    );
    for (const event of LIFECYCLE_EVENTS) {
      lines.push(`nexira_quick_battle_lifecycle_events_total{event="${event}"} ${this.lifecycleEvents.get(event) ?? 0}`);
    }
    return `${lines.join('\n')}\n`;
  }
}
