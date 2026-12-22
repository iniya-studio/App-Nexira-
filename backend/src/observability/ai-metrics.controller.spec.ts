import { UnauthorizedException } from '@nestjs/common';
import { AiMetricsController } from './ai-metrics.controller';
import { AiOperationalMetricsService } from './ai-operational-metrics.service';

describe('AiMetricsController', () => {
  const originalToken = process.env.METRICS_BEARER_TOKEN;
  let controller: AiMetricsController;

  beforeEach(() => {
    controller = new AiMetricsController(new AiOperationalMetricsService());
    process.env.METRICS_BEARER_TOKEN = 'test-metrics-token';
  });

  afterAll(() => {
    if (originalToken === undefined) {
      delete process.env.METRICS_BEARER_TOKEN;
    } else {
      process.env.METRICS_BEARER_TOKEN = originalToken;
    }
  });

  it('fails closed when the server token is not configured', () => {
    delete process.env.METRICS_BEARER_TOKEN;
    expect(() => controller.metricsEndpoint('Bearer test-metrics-token')).toThrow(UnauthorizedException);
  });

  it('rejects missing and incorrect bearer credentials', () => {
    expect(() => controller.metricsEndpoint()).toThrow(UnauthorizedException);
    expect(() => controller.metricsEndpoint('Basic test-metrics-token')).toThrow(UnauthorizedException);
    expect(() => controller.metricsEndpoint('Bearer wrong-token')).toThrow(UnauthorizedException);
  });

  it('returns Prometheus exposition only for the configured bearer token', () => {
    const output = controller.metricsEndpoint('Bearer test-metrics-token');
    expect(output).toContain('# TYPE nexira_ai_provider_requests_total counter');
    expect(output).toContain('component="question_generator"');
    expect(output).toContain('component="ai_opponent"');
    expect(output).toContain('component="ai_judge"');
  });
});
