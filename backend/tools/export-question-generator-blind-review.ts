import { readFileSync, writeFileSync } from 'node:fs';
import {
  buildQuestionGeneratorBlindReviewPacket,
  sha256Hex,
  validateQuestionGeneratorDataset,
} from '../src/modules/match/question-generator-evaluation';

function main(): void {
  const [datasetPath, outputPath] = process.argv.slice(2);
  if (!datasetPath) {
    throw new Error(
      'Usage: npm run question-generator:blind-review -- <dataset.json> [blind-review-packet.json]',
    );
  }

  const datasetBytes = readFileSync(datasetPath);
  const dataset = validateQuestionGeneratorDataset(JSON.parse(datasetBytes.toString('utf8')) as unknown);
  const packet = buildQuestionGeneratorBlindReviewPacket({
    dataset,
    datasetArtifactSha256: sha256Hex(datasetBytes),
  });
  const output = JSON.stringify(packet, null, 2) + '\n';
  if (outputPath) {
    writeFileSync(outputPath, output, { encoding: 'utf8', flag: 'wx' });
    process.stdout.write('Question Generator blind review packet written: ' + outputPath + '\n');
  } else {
    process.stdout.write(output);
  }
}

try {
  main();
} catch (error) {
  const message = error instanceof Error ? error.message : 'Unknown blind-review export failure';
  process.stderr.write('Question Generator blind review export failed: ' + message + '\n');
  process.exitCode = 1;
}
