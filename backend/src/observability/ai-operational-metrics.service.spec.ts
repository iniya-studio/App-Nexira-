import { AiOperationalMetricsService } from './ai-operational-metrics.service';

describe('AiOperationalMetricsService', () => {
  let service: AiOperationalMetricsService;

  beforeEach(() => {
    service = new AiOperationalMetricsService();
  });

  it('records provider success and failure without exposing error text as labels', async () => {
    await service.trackProviderCall('ai_judge', async () => 'ok');
    await expect(service.trackProviderCall('ai_judge', async () => {
      throw new Error('secret-bearing provider error');
    })).rejects.toThrow('secret-bearing provider error');
    const output = service.renderPrometheus();
    expect(output).toContain('component="ai_judge",outcome="success"} 1');
    expect(output).toContain('component="ai_judge",outcome="error"} 1');
    expect(output).not.toContain('secret-bearing');
  });

  it('exports latency histograms and worker heartbeat/error metrics', () => {
    service.markWorkerPoll('question_generator');
    service.recordWorkerPollError('question_generator');
    const output = service.renderPrometheus();
    expect(output).toContain('nexira_ai_provider_request_duration_seconds_bucket');
    expect(output).toContain('nexira_ai_worker_last_poll_timestamp_seconds{mode="1vai",component="question_generator"}');
    expect(output).toContain('nexira_ai_worker_poll_errors_total{mode="1vai",component="question_generator"} 1');
  });
});
