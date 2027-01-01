import { readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import {
  buildQuestionGeneratorBlindReviewPacket,
  buildQuestionGeneratorIndependentAnswerCoverageReport,
  sha256Hex,
  validateQuestionGeneratorDataset,
} from '../src/modules/match/question-generator-evaluation';

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}

function main(): void {
  const [datasetPath, packetPath, responsePath, outputPath] = process.argv.slice(2);
  if (!datasetPath || !packetPath || !responsePath) {
    throw new Error(
      'Usage: npm run question-generator:independent-coverage -- <dataset.json> <blind-review-packet.json> <independent-answer-response.json> [coverage-report.json]',
    );
  }

  const datasetBytes = readFileSync(datasetPath);
  const dataset = validateQuestionGeneratorDataset(JSON.parse(datasetBytes.toString('utf8')) as unknown);
  const datasetArtifactSha256 = sha256Hex(datasetBytes);
  const expectedPacket = buildQuestionGeneratorBlindReviewPacket({
    dataset,
    datasetArtifactSha256,
  });

  const packetBytes = readFileSync(packetPath);
  const packet = readJson(packetPath);
  if (!isDeepStrictEqual(packet, expectedPacket)) {
    throw new Error(
      'Blind review packet does not exactly match the allowlisted packet rebuilt from the supplied dataset',
    );
  }

  const responseBytes = readFileSync(responsePath);
  const responseArtifact = JSON.parse(responseBytes.toString('utf8')) as unknown;
  const report = buildQuestionGeneratorIndependentAnswerCoverageReport({
    dataset,
    datasetArtifactSha256,
    blindPacketArtifactSha256: sha256Hex(packetBytes),
    responseArtifactSha256: sha256Hex(responseBytes),
    responseArtifact,
    generatedAt: new Date().toISOString(),
  });
  const output = JSON.stringify(report, null, 2) + '\n';
  if (outputPath) {
    writeFileSync(outputPath, output, { encoding: 'utf8', flag: 'wx' });
    process.stdout.write('Independent-answer coverage report written: ' + outputPath + '\n');
  } else {
    process.stdout.write(output);
  }
}

try {
  main();
} catch (error) {
  const message = error instanceof Error ? error.message : 'Unknown independent-answer coverage report failure';
  process.stderr.write('Question Generator independent-answer coverage report failed: ' + message + '\n');
  process.exitCode = 1;
}
