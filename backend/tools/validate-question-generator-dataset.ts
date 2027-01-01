import { readFileSync } from 'node:fs';
import {
  getQuestionGeneratorLocaleRegistrySnapshot,
  sha256Hex,
  validateQuestionGeneratorDataset,
} from '../src/modules/match/question-generator-evaluation';

function main(): void {
  const inputPath = process.argv[2];
  if (!inputPath) {
    throw new Error('Usage: npm run question-generator:validate -- <dataset.json>');
  }

  const artifactBytes = readFileSync(inputPath);
  const parsed: unknown = JSON.parse(artifactBytes.toString('utf8'));
  const dataset = validateQuestionGeneratorDataset(parsed);
  const expectedLocales = getQuestionGeneratorLocaleRegistrySnapshot();
  const missingRegistryLocales = expectedLocales.filter(
    (locale) => !dataset.requiredLocales.includes(locale),
  );

  process.stdout.write(JSON.stringify({
    status: 'VALID',
    datasetId: dataset.datasetId,
    datasetVersion: dataset.version,
    evidenceClass: dataset.evidenceClass,
    split: dataset.split,
    packageCount: dataset.packages.length,
    requiredLocaleCount: dataset.requiredLocales.length,
    registryLocaleCount: expectedLocales.length,
    registryLocalesNotIncluded: missingRegistryLocales,
    artifactSha256: sha256Hex(artifactBytes),
    note: 'Structural and provenance validation only; no content-quality or human-review claim is made.',
  }, null, 2) + '\n');
}

try {
  main();
} catch (error) {
  const message = error instanceof Error ? error.message : 'Unknown validation failure';
  process.stderr.write('Question Generator dataset validation failed: ' + message + '\n');
  process.exitCode = 1;
}
