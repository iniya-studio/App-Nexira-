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
  it('records Quick Battle provider calls, all six worker heartbeats, and bounded lifecycle events', async () => {
    await service.trackProviderCall('question_generator', async () => 'ok', 'quick_battle');
    await expect(service.trackProviderCall('ai_judge', async () => {
      throw new Error('participant response must never become a label');
    }, 'quick_battle')).rejects.toThrow('participant response must never become a label');
    for (const component of ['qb_question_generator', 'qb_round_publisher', 'qb_answer_judge', 'qb_round_finalizer', 'qb_result_finalizer', 'qb_weekly_ingestion', 'qb_weekly_closure'] as const) {
      service.markWorkerPoll(component, 'quick_battle');
    }
    service.recordWorkerPollError('qb_answer_judge', 'quick_battle');
    service.recordLifecycleEvent('match_voided');
    service.recordLifecycleEvent('result_finalized');
    service.recordLifecycleEvent('weekly_event_closed');
    const output = service.renderPrometheus();
    expect(output).toContain('nexira_ai_provider_requests_total{mode="quick_battle",component="question_generator",outcome="success"} 1');
    expect(output).toContain('nexira_ai_provider_requests_total{mode="quick_battle",component="ai_judge",outcome="error"} 1');
    expect(output).toContain('nexira_ai_worker_last_poll_timestamp_seconds{mode="quick_battle",component="qb_result_finalizer"}');
    expect(output).toContain('nexira_ai_worker_last_poll_timestamp_seconds{mode="quick_battle",component="qb_weekly_closure"}');
    expect(output).toContain('nexira_ai_worker_poll_errors_total{mode="quick_battle",component="qb_answer_judge"} 1');
    expect(output).toContain('nexira_quick_battle_lifecycle_events_total{event="match_voided"} 1');
    expect(output).toContain('nexira_quick_battle_lifecycle_events_total{event="result_finalized"} 1');
    expect(output).toContain('nexira_quick_battle_lifecycle_events_total{event="weekly_event_closed"} 1');
    expect(output).not.toContain('participant response');
  });
});
