import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  evaluateJudgePredictions,
  getApprovedEvaluationCases,
  type EvaluationDataset,
  type JudgePrediction,
} from '../src/modules/match/ai-judge-evaluation';

function main(): void {
  const datasetPath = resolve(__dirname, '../evaluation/ai-judge-v1.json');
  const dataset = JSON.parse(readFileSync(datasetPath, 'utf8')) as EvaluationDataset;
  const approved = getApprovedEvaluationCases(dataset);
  const pending = dataset.cases.length - approved.length;
  const predictionPath = process.argv[2];
  if (!predictionPath) {
    process.stdout.write(JSON.stringify({
      datasetId: dataset.datasetId,
      version: dataset.version,
      totalCases: dataset.cases.length,
      humanApprovedCases: approved.length,
      pendingHumanReview: pending,
      message: 'No metrics calculated. Supply predictions for every human-approved case after review and provider evaluation.',
    }, null, 2) + '\n');
    process.exitCode = 2;
    return;
  }
  const predictions = JSON.parse(readFileSync(resolve(process.cwd(), predictionPath), 'utf8')) as JudgePrediction[];
  const result = evaluateJudgePredictions(dataset, predictions);
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}

try {
  main();
} catch (error) {
  process.stderr.write(`AI Judge evaluation failed: ${error instanceof Error ? error.message : 'Unknown error'}\n`);
  process.exitCode = 1;
}
