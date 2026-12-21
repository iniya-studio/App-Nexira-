import { createHash } from 'node:crypto';
import type { EvaluationDatasetSplit } from './ai-judge-evaluation';

export type AiJudgeRunManifest = {
  manifestVersion: 1;
  runId: string;
  dataset: {
    id: string;
    version: string;
    split: EvaluationDatasetSplit;
  };
  provider: {
    name: string;
    model: string;
  };
  judge: {
    policyVersion: string;
    promptVersion: string;
    schemaVersion: string;
  };
  runtime: {
    nodeVersion: string;
    applicationCommit: string;
    configurationVersion: string;
  };
  locales: string[];
  startedAt: string;
  sourceBatches: string[];
  predictions: {
    fileName: string;
    sha256: string;
    caseCount: number;
  };
};

function assertRecord(value: unknown, field: string): asserts value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${field} must be an object`);
  }
}

function assertExactKeys(value: Record<string, unknown>, keys: string[], field: string): void {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new Error(`${field} must contain exactly: ${expected.join(', ')}`);
  }
}

function requiredString(value: unknown, field: string): asserts value is string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${field} must be a non-empty string`);
  }
}

function isValidIsoTimestamp(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|([+-])(\d{2}):(\d{2}))$/.exec(value);
  if (!match) return false;
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, , , offsetHourText, offsetMinuteText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const offsetHour = offsetHourText === undefined ? 0 : Number(offsetHourText);
  const offsetMinute = offsetMinuteText === undefined ? 0 : Number(offsetMinuteText);
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59 ||
      offsetHour > 23 || offsetMinute > 59) return false;
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day >= 1 && day <= daysInMonth[month - 1] && Number.isFinite(Date.parse(value));
}

function assertStringArray(value: unknown, field: string): asserts value is string[] {
  if (!Array.isArray(value) || value.length === 0 ||
      value.some(item => typeof item !== 'string' || item.trim().length === 0) ||
      new Set(value).size !== value.length) {
    throw new Error(`${field} must be a non-empty array of unique non-empty strings`);
  }
}

export function sha256Hex(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

export function validateAiJudgeRunManifest(
  input: unknown,
  expected: {
    datasetId: string;
    datasetVersion: string;
    datasetSplit: EvaluationDatasetSplit;
    locales: string[];
    predictionContent: string | Buffer;
    predictionCount: number;
  },
): AiJudgeRunManifest {
  assertRecord(input, 'Run manifest');
  assertExactKeys(input, [
    'manifestVersion', 'runId', 'dataset', 'provider', 'judge',
    'runtime', 'locales', 'startedAt', 'sourceBatches', 'predictions',
  ], 'Run manifest');
  if (input.manifestVersion !== 1) throw new Error('manifestVersion must be 1');
  requiredString(input.runId, 'runId');

  assertRecord(input.dataset, 'dataset');
  assertExactKeys(input.dataset, ['id', 'version', 'split'], 'dataset');
  requiredString(input.dataset.id, 'dataset.id');
  requiredString(input.dataset.version, 'dataset.version');
  if (!['seed_workflow', 'pipeline_pilot', 'development_calibration', 'locked_holdout'].includes(String(input.dataset.split))) {
    throw new Error('dataset.split is unsupported');
  }
  if (input.dataset.id !== expected.datasetId || input.dataset.version !== expected.datasetVersion) {
    throw new Error('Run manifest dataset ID/version does not match the evaluated dataset');
  }
  if (input.dataset.split !== expected.datasetSplit) {
    throw new Error('Run manifest dataset split does not match the evaluated dataset');
  }

  assertRecord(input.provider, 'provider');
  assertExactKeys(input.provider, ['name', 'model'], 'provider');
  requiredString(input.provider.name, 'provider.name');
  requiredString(input.provider.model, 'provider.model');

  assertRecord(input.judge, 'judge');
  assertExactKeys(input.judge, ['policyVersion', 'promptVersion', 'schemaVersion'], 'judge');
  requiredString(input.judge.policyVersion, 'judge.policyVersion');
  requiredString(input.judge.promptVersion, 'judge.promptVersion');
  requiredString(input.judge.schemaVersion, 'judge.schemaVersion');

  assertRecord(input.runtime, 'runtime');
  assertExactKeys(input.runtime, ['nodeVersion', 'applicationCommit', 'configurationVersion'], 'runtime');
  requiredString(input.runtime.nodeVersion, 'runtime.nodeVersion');
  requiredString(input.runtime.applicationCommit, 'runtime.applicationCommit');
  requiredString(input.runtime.configurationVersion, 'runtime.configurationVersion');

  assertStringArray(input.locales, 'locales');
  const actualLocales = [...input.locales].sort();
  const expectedLocales = [...expected.locales].sort();
  if (actualLocales.length !== expectedLocales.length ||
      actualLocales.some((locale, index) => locale !== expectedLocales[index])) {
    throw new Error('Run manifest locales must exactly match approved dataset locales');
  }
  requiredString(input.startedAt, 'startedAt');
  if (!isValidIsoTimestamp(input.startedAt)) {
    throw new Error('startedAt must be a valid ISO-8601 timestamp');
  }
  assertStringArray(input.sourceBatches, 'sourceBatches');

  assertRecord(input.predictions, 'predictions');
  assertExactKeys(input.predictions, ['fileName', 'sha256', 'caseCount'], 'predictions');
  requiredString(input.predictions.fileName, 'predictions.fileName');
  if (input.predictions.fileName.includes('/') || input.predictions.fileName.includes('\\')) {
    throw new Error('predictions.fileName must be a file name, not a path');
  }
  if (typeof input.predictions.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(input.predictions.sha256)) {
    throw new Error('predictions.sha256 must be a lowercase SHA-256 hex digest');
  }
  if (!Number.isInteger(input.predictions.caseCount) || input.predictions.caseCount !== expected.predictionCount) {
    throw new Error('predictions.caseCount must match the evaluated prediction count');
  }
  const actualChecksum = sha256Hex(expected.predictionContent);
  if (input.predictions.sha256 !== actualChecksum) {
    throw new Error('Prediction artifact SHA-256 does not match the run manifest');
  }

  return input as unknown as AiJudgeRunManifest;
}
