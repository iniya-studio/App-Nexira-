import { Injectable } from '@nestjs/common';

type AiComponent = 'question_generator' | 'ai_opponent' | 'ai_judge';
type Outcome = 'success' | 'error';
const COMPONENTS: AiComponent[] = ['question_generator', 'ai_opponent', 'ai_judge'];
const BUCKETS_SECONDS = [0.1, 0.25, 0.5, 1, 2, 5, 10, 20];

@Injectable()
export class AiOperationalMetricsService {
  private readonly providerCalls = new Map<string, number>();
  private readonly durationBuckets = new Map<string, number>();
  private readonly durationCount = new Map<AiComponent, number>();
  private readonly durationSum = new Map<AiComponent, number>();
  private readonly workerPollErrors = new Map<AiComponent, number>();
  private readonly lastPollSeconds = new Map<AiComponent, number>();

  async trackProviderCall<T>(component: AiComponent, operation: () => Promise<T>): Promise<T> {
    const started = Date.now();
    let outcome: Outcome = 'success';
    try {
      return await operation();
    } catch (error) {
      outcome = 'error';
      throw error;
    } finally {
      const elapsed = Math.max(0, (Date.now() - started) / 1000);
      const key = `${component}|${outcome}`;
      this.providerCalls.set(key, (this.providerCalls.get(key) ?? 0) + 1);
      this.durationCount.set(component, (this.durationCount.get(component) ?? 0) + 1);
      this.durationSum.set(component, (this.durationSum.get(component) ?? 0) + elapsed);
      for (const bucket of BUCKETS_SECONDS) {
        if (elapsed <= bucket) {
          const bucketKey = `${component}|${bucket}`;
          this.durationBuckets.set(bucketKey, (this.durationBuckets.get(bucketKey) ?? 0) + 1);
        }
      }
      const infinityKey = `${component}|+Inf`;
      this.durationBuckets.set(infinityKey, (this.durationBuckets.get(infinityKey) ?? 0) + 1);
    }
  }

  markWorkerPoll(component: AiComponent): void {
    this.lastPollSeconds.set(component, Date.now() / 1000);
  }

  recordWorkerPollError(component: AiComponent): void {
    this.workerPollErrors.set(component, (this.workerPollErrors.get(component) ?? 0) + 1);
  }

  renderPrometheus(): string {
    const lines = [
      '# HELP nexira_ai_provider_requests_total AI provider calls by 1vAI component and outcome.',
      '# TYPE nexira_ai_provider_requests_total counter',
    ];
    for (const component of COMPONENTS) {
      for (const outcome of ['success', 'error'] as const) {
        lines.push(`nexira_ai_provider_requests_total{mode="1vai",component="${component}",outcome="${outcome}"} ${this.providerCalls.get(`${component}|${outcome}`) ?? 0}`);
      }
    }
    lines.push(
      '# HELP nexira_ai_provider_request_duration_seconds AI provider request duration.',
      '# TYPE nexira_ai_provider_request_duration_seconds histogram',
    );
    for (const component of COMPONENTS) {
      for (const bucket of BUCKETS_SECONDS) {
        lines.push(`nexira_ai_provider_request_duration_seconds_bucket{mode="1vai",component="${component}",le="${bucket}"} ${this.durationBuckets.get(`${component}|${bucket}`) ?? 0}`);
      }
      lines.push(`nexira_ai_provider_request_duration_seconds_bucket{mode="1vai",component="${component}",le="+Inf"} ${this.durationBuckets.get(`${component}|+Inf`) ?? 0}`);
      lines.push(`nexira_ai_provider_request_duration_seconds_sum{mode="1vai",component="${component}"} ${this.durationSum.get(component) ?? 0}`);
      lines.push(`nexira_ai_provider_request_duration_seconds_count{mode="1vai",component="${component}"} ${this.durationCount.get(component) ?? 0}`);
    }
    lines.push(
      '# HELP nexira_ai_worker_last_poll_timestamp_seconds Unix timestamp of the most recent worker poll.',
      '# TYPE nexira_ai_worker_last_poll_timestamp_seconds gauge',
    );
    for (const component of COMPONENTS) {
      lines.push(`nexira_ai_worker_last_poll_timestamp_seconds{mode="1vai",component="${component}"} ${this.lastPollSeconds.get(component) ?? 0}`);
    }
    lines.push(
      '# HELP nexira_ai_worker_poll_errors_total Worker polling-loop errors.',
      '# TYPE nexira_ai_worker_poll_errors_total counter',
    );
    for (const component of COMPONENTS) {
      lines.push(`nexira_ai_worker_poll_errors_total{mode="1vai",component="${component}"} ${this.workerPollErrors.get(component) ?? 0}`);
    }
    return `${lines.join('\n')}\n`;
  }
}
