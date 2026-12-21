import {
  sha256Hex,
  validateAiJudgeRunManifest,
  type AiJudgeRunManifest,
} from './ai-judge-run-manifest';

const predictionsContent = JSON.stringify([
  { caseId: 'case-1', status: 'completed', decision: 'CORRECT', confidence: 0.9 },
]);
const manifest: AiJudgeRunManifest = {
  manifestVersion: 1,
  runId: 'run-2026-12-20-seed-001',
  dataset: { id: 'nexira-ai-judge-v1', version: '1.0.3', split: 'seed_workflow' },
  provider: { name: 'provider-not-yet-run', model: 'not-yet-run' },
  judge: {
    policyVersion: 'free-text-semantic-v2-confidence-probability',
    promptVersion: 'prompt-v1',
    schemaVersion: 'schema-v1',
  },
  runtime: {
    nodeVersion: 'v24.0.0',
    applicationCommit: '0123456789abcdef',
    configurationVersion: 'evaluation-config-v1',
  },
  locales: ['en'],
  startedAt: '2026-12-20T12:00:00.000Z',
  sourceBatches: ['seed-workflow-batch-1'],
  predictions: {
    fileName: 'predictions.json',
    sha256: sha256Hex(predictionsContent),
    caseCount: 1,
  },
};

const expected: Parameters<typeof validateAiJudgeRunManifest>[1] = {
  datasetId: 'nexira-ai-judge-v1',
  datasetVersion: '1.0.3',
  datasetSplit: 'seed_workflow',
  locales: ['en'],
  predictionContent: predictionsContent,
  predictionCount: 1,
};

describe('AI Judge run manifest', () => {
  it('accepts a complete manifest bound to the exact dataset, locale set and prediction bytes', () => {
    expect(validateAiJudgeRunManifest(manifest, expected)).toEqual(manifest);
  });

  it('rejects a prediction artifact whose checksum differs', () => {
    expect(() => validateAiJudgeRunManifest(manifest, {
      ...expected,
      predictionContent: predictionsContent + ' ',
    })).toThrow('SHA-256 does not match');
  });

  it('rejects dataset version or locale drift', () => {
    expect(() => validateAiJudgeRunManifest(manifest, {
      ...expected,
      datasetVersion: '1.0.2',
    })).toThrow('dataset ID/version');
    expect(() => validateAiJudgeRunManifest(manifest, {
      ...expected,
      locales: ['en', 'fa'],
    })).toThrow('locales must exactly match');
  });

  it('rejects a manifest split that differs from the dataset split', () => {
    expect(() => validateAiJudgeRunManifest(manifest, {
      ...expected,
      datasetSplit: 'locked_holdout',
    })).toThrow('dataset split does not match');
  });

  it('rejects missing provenance fields and unexpected fields', () => {
    const missingProviderModel = {
      ...manifest,
      provider: { name: 'provider' },
    };
    expect(() => validateAiJudgeRunManifest(missingProviderModel, expected)).toThrow('provider must contain exactly');
    expect(() => validateAiJudgeRunManifest({ ...manifest, apiKey: 'must-not-be-recorded' }, expected))
      .toThrow('Run manifest must contain exactly');
  });

  it('rejects a single Windows-style path separator in the prediction filename', () => {
    expect(() => validateAiJudgeRunManifest({
      ...manifest,
      predictions: { ...manifest.predictions, fileName: 'folder\\predictions.json' },
    }, expected)).toThrow('file name, not a path');
  });

  it('rejects impossible calendar dates and accepts a valid leap day in startedAt', () => {
    expect(() => validateAiJudgeRunManifest({
      ...manifest,
      startedAt: '2026-02-31T12:00:00.000Z',
    }, expected)).toThrow('startedAt must be a valid ISO-8601 timestamp');
    expect(() => validateAiJudgeRunManifest({
      ...manifest,
      startedAt: '2025-02-29T12:00:00.000Z',
    }, expected)).toThrow('startedAt must be a valid ISO-8601 timestamp');
    expect(validateAiJudgeRunManifest({
      ...manifest,
      startedAt: '2024-02-29T12:00:00.000Z',
    }, expected).startedAt).toBe('2024-02-29T12:00:00.000Z');
  });

  it('rejects a prediction count that differs from the artifact metadata', () => {
    expect(() => validateAiJudgeRunManifest({
      ...manifest,
      predictions: { ...manifest.predictions, caseCount: 2 },
    }, expected)).toThrow('caseCount must match');
  });
});
