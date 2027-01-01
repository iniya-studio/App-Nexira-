import { readFileSync, writeFileSync } from 'node:fs';
import {
  buildQuestionGeneratorReviewReport,
  sha256Hex,
  validateQuestionGeneratorDataset,
} from '../src/modules/match/question-generator-evaluation';

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}

function main(): void {
  const [datasetPath, reviewsPath, adjudicationsPath, outputPath] = process.argv.slice(2);
  if (!datasetPath || !reviewsPath || !adjudicationsPath) {
    throw new Error(
      'Usage: npm run question-generator:report -- <dataset.json> <review-annotations.json> <adjudications.json> [report.json]',
    );
  }

  const datasetBytes = readFileSync(datasetPath);
  const dataset = validateQuestionGeneratorDataset(JSON.parse(datasetBytes.toString('utf8')) as unknown);
  const annotations = readJson(reviewsPath);
  const adjudications = readJson(adjudicationsPath);
  if (!Array.isArray(annotations)) throw new Error('Review annotations input must be a JSON array');
  if (!Array.isArray(adjudications)) throw new Error('Adjudications input must be a JSON array');

  const report = buildQuestionGeneratorReviewReport({
    dataset,
    datasetArtifactSha256: sha256Hex(datasetBytes),
    annotations,
    adjudications,
    generatedAt: new Date().toISOString(),
  });
  const output = JSON.stringify(report, null, 2) + '\n';
  if (outputPath) {
    writeFileSync(outputPath, output, { encoding: 'utf8', flag: 'wx' });
    process.stdout.write('Question Generator review report written: ' + outputPath + '\n');
  } else {
    process.stdout.write(output);
  }
}

try {
  main();
} catch (error) {
  const message = error instanceof Error ? error.message : 'Unknown report failure';
  process.stderr.write('Question Generator review report failed: ' + message + '\n');
  process.exitCode = 1;
}
