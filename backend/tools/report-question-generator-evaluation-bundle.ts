import { readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import {
  buildQuestionGeneratorBlindReviewPacket,
  buildQuestionGeneratorIndependentAnswerCoverageReport,
  buildQuestionGeneratorReviewReport,
  sha256Hex,
  validateQuestionGeneratorDataset,
} from '../src/modules/match/question-generator-evaluation';

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}

function main(): void {
  const [datasetPath, annotationsPath, adjudicationsPath, packetPath, responsePath, outputPath] =
    process.argv.slice(2);
  if (!datasetPath || !annotationsPath || !adjudicationsPath || !packetPath || !responsePath) {
    throw new Error(
      'Usage: npm run question-generator:evaluation-bundle -- <dataset.json> <review-annotations.json> <adjudications.json> <blind-review-packet.json> <independent-answer-response.json> [evaluation-bundle.json]',
    );
  }

  const datasetBytes = readFileSync(datasetPath);
  const dataset = validateQuestionGeneratorDataset(JSON.parse(datasetBytes.toString('utf8')) as unknown);
  const annotationsBytes = readFileSync(annotationsPath);
  const annotations = JSON.parse(annotationsBytes.toString('utf8')) as unknown;
  const adjudicationsBytes = readFileSync(adjudicationsPath);
  const adjudications = JSON.parse(adjudicationsBytes.toString('utf8')) as unknown;
  if (!Array.isArray(annotations)) throw new Error('Review annotations input must be a JSON array');
  if (!Array.isArray(adjudications)) throw new Error('Adjudications input must be a JSON array');

  const datasetArtifactSha256 = sha256Hex(datasetBytes);
  const generatedAt = new Date().toISOString();
  const reviewReport = buildQuestionGeneratorReviewReport({
    dataset,
    datasetArtifactSha256,
    annotations,
    adjudications,
    generatedAt,
  });

  const expectedPacket = buildQuestionGeneratorBlindReviewPacket({
    dataset,
    datasetArtifactSha256,
  });
  const packetBytes = readFileSync(packetPath);
  const packet = JSON.parse(packetBytes.toString('utf8')) as unknown;
  if (!isDeepStrictEqual(packet, expectedPacket)) {
    throw new Error(
      'Blind review packet does not exactly match the allowlisted packet rebuilt from the supplied dataset',
    );
  }

  const responseBytes = readFileSync(responsePath);
  const responseArtifact = JSON.parse(responseBytes.toString('utf8')) as unknown;
  const independentAnswerCoverageReport = buildQuestionGeneratorIndependentAnswerCoverageReport({
    dataset,
    datasetArtifactSha256,
    blindPacketArtifactSha256: sha256Hex(packetBytes),
    responseArtifactSha256: sha256Hex(responseBytes),
    responseArtifact,
    generatedAt,
  });

  const bundle = {
    bundleVersion: 1,
    generatedAt,
    dataset: {
      datasetId: dataset.datasetId,
      datasetVersion: dataset.version,
      evidenceClass: dataset.evidenceClass,
      split: dataset.split,
      artifactSha256: datasetArtifactSha256,
    },
    review: {
      annotationArtifactSha256: sha256Hex(annotationsBytes),
      adjudicationArtifactSha256: sha256Hex(adjudicationsBytes),
      report: reviewReport,
    },
    independentAnswers: {
      blindPacketArtifactSha256: sha256Hex(packetBytes),
      responseArtifactSha256: sha256Hex(responseBytes),
      coverageReport: independentAnswerCoverageReport,
    },
    note: 'Separate evidence tracks are bundled for traceability only. Independent answers are not converted into review annotations, correctness labels, adjudications, acceptance decisions, or release decisions.',
  };
  const output = JSON.stringify(bundle, null, 2) + '\n';
  if (outputPath) {
    writeFileSync(outputPath, output, { encoding: 'utf8', flag: 'wx' });
    process.stdout.write('Question Generator evaluation bundle written: ' + outputPath + '\n');
  } else {
    process.stdout.write(output);
  }
}

try {
  main();
} catch (error) {
  const message = error instanceof Error ? error.message : 'Unknown evaluation bundle failure';
  process.stderr.write('Question Generator evaluation bundle failed: ' + message + '\n');
  process.exitCode = 1;
}
