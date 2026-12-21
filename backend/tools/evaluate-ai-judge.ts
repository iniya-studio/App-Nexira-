import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import {
  evaluateJudgePredictions,
  getApprovedEvaluationCases,
  type EvaluationDataset,
  type JudgePredictionOutcome,
} from '../src/modules/match/ai-judge-evaluation';
import { validateAiJudgeRunManifest } from '../src/modules/match/ai-judge-run-manifest';

function main(): void {
  const datasetPath = resolve(__dirname, '../evaluation/ai-judge-v1.json');
  const dataset = JSON.parse(readFileSync(datasetPath, 'utf8')) as EvaluationDataset;
  const approved = getApprovedEvaluationCases(dataset);
  const pending = dataset.cases.length - approved.length;
  const predictionArgument = process.argv[2];
  const manifestArgument = process.argv[3];
  if (!predictionArgument || !manifestArgument) {
    process.stdout.write(JSON.stringify({
      datasetId: dataset.datasetId,
      version: dataset.version,
      totalCases: dataset.cases.length,
      humanApprovedCases: approved.length,
      pendingHumanReview: pending,
      message: 'No metrics calculated. Supply both a predictions JSON file and its run manifest after provider evaluation.',
      usage: 'npm run ai-judge:eval -- <predictions.json> <run-manifest.json>',
    }, null, 2) + '\n');
    process.exitCode = 2;
    return;
  }

  const predictionPath = resolve(process.cwd(), predictionArgument);
  const manifestPath = resolve(process.cwd(), manifestArgument);
  const predictionContent = readFileSync(predictionPath, 'utf8');
  const predictions = JSON.parse(predictionContent) as JudgePredictionOutcome[];
  const manifestInput: unknown = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const approvedLocales = [...new Set(approved.map(item => item.locale))].sort();
  const runManifest = validateAiJudgeRunManifest(manifestInput, {
    datasetId: dataset.datasetId,
    datasetVersion: dataset.version,
    datasetSplit: dataset.split,
    locales: approvedLocales,
    predictionContent,
    predictionCount: Array.isArray(predictions) ? predictions.length : -1,
  });
  if (runManifest.predictions.fileName !== basename(predictionPath)) {
    throw new Error('Run manifest predictions.fileName does not match the supplied prediction artifact');
  }

  const result = evaluateJudgePredictions(dataset, predictions);
  process.stdout.write(JSON.stringify({ runManifest, evaluation: result }, null, 2) + '\n');
}

try {
  main();
} catch (error) {
  process.stderr.write(`AI Judge evaluation failed: ${error instanceof Error ? error.message : 'Unknown error'}\n`);
  process.exitCode = 1;
}
