import { readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import {
  buildQuestionGeneratorBlindReviewPacket,
  sha256Hex,
  validateQuestionGeneratorDataset,
  validateQuestionGeneratorIndependentAnswerResponseArtifact,
} from '../src/modules/match/question-generator-evaluation';

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}

function main(): void {
  const [datasetPath, packetPath, responsePath, outputPath] = process.argv.slice(2);
  if (!datasetPath || !packetPath || !responsePath) {
    throw new Error(
      'Usage: npm run question-generator:independent-response -- <dataset.json> <blind-review-packet.json> <independent-answer-response.json> [validated-response.json]',
    );
  }

  const datasetBytes = readFileSync(datasetPath);
  const dataset = validateQuestionGeneratorDataset(JSON.parse(datasetBytes.toString('utf8')) as unknown);
  const expectedPacket = buildQuestionGeneratorBlindReviewPacket({
    dataset,
    datasetArtifactSha256: sha256Hex(datasetBytes),
  });

  const packetBytes = readFileSync(packetPath);
  const packet = readJson(packetPath);
  if (!isDeepStrictEqual(packet, expectedPacket)) {
    throw new Error('Blind review packet does not exactly match the allowlisted packet rebuilt from the supplied dataset');
  }

  const response = readJson(responsePath);
  const validated = validateQuestionGeneratorIndependentAnswerResponseArtifact(
    response,
    expectedPacket,
    sha256Hex(packetBytes),
  );
  const output = JSON.stringify(validated, null, 2) + '\n';
  if (outputPath) {
    writeFileSync(outputPath, output, { encoding: 'utf8', flag: 'wx' });
    process.stdout.write('Validated independent answer response written: ' + outputPath + '\n');
  } else {
    process.stdout.write(output);
  }
}

try {
  main();
} catch (error) {
  const message = error instanceof Error ? error.message : 'Unknown independent-response validation failure';
  process.stderr.write('Question Generator independent response validation failed: ' + message + '\n');
  process.exitCode = 1;
}
