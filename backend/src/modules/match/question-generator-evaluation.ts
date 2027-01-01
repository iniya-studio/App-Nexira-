import { createHash } from 'node:crypto';
import { ENABLED_LOCALES, isEnabledLocale } from '../../common/localization/locale-registry';
import { normalizedQuestionFingerprint } from './question-validation';
import type { GeneratedQuestion } from './question.types';

export type QuestionGeneratorEvidenceClass =
  | 'synthetic_fixture'
  | 'real_development_sample'
  | 'locked_release_holdout'
  | 'production_monitoring';

export type QuestionGeneratorDatasetSplit =
  | 'development'
  | 'locked_holdout'
  | 'production_monitoring';

export type QuestionGeneratorReviewDimension =
  | 'factual_correctness'
  | 'answer_key_correctness'
  | 'single_answer_validity'
  | 'topic_relevance'
  | 'difficulty_fit'
  | 'answerability'
  | 'multiple_choice_distractors'
  | 'free_text_rubric'
  | 'language_naturalness'
  | 'cross_locale_semantic_equivalence'
  | 'novelty';

export type QuestionGeneratorReviewRating =
  | 'PASS'
  | 'MINOR_ISSUE'
  | 'MAJOR_ISSUE'
  | 'CRITICAL_FAILURE'
  | 'NOT_APPLICABLE';

export type QuestionGeneratorLocalizedRendering = {
  prompt: string;
  expectedAnswer: string;
  options: Record<string, string>;
  gradingRubric: Record<string, unknown>;
};

export type QuestionGeneratorPackage = {
  caseId: string;
  questionFamilyId: string;
  sourceBatchId: string;
  capturedAt: string;
  evidenceClass: QuestionGeneratorEvidenceClass;
  provenance: {
    sourceEnvironment: 'local' | 'ci' | 'staging' | 'production' | 'other';
    applicationCommit: string;
    generatorVersion: string;
    provider: string;
    model: string;
    generationPolicyVersion: string;
    schemaVersion: string;
    contentVersion: string;
    localeRegistryVersion: string;
  };
  requiredLocales: string[];
  question: {
    category: string;
    subcategoryId: string | null;
    difficulty: string;
    canonicalLanguage: string;
    answerType: 'MULTIPLE_CHOICE' | 'FREE_TEXT';
    canonicalPrompt: string;
    canonicalOptions: Array<{ id: string; text: string }> | null;
    answerKey: string;
    gradingRubric: Record<string, unknown>;
    localized: Record<string, QuestionGeneratorLocalizedRendering>;
    timeLimitSeconds: number;
    contentFingerprint?: string;
  };
  systemSignals: {
    structuralValidation: 'passed' | 'failed' | 'not_run';
    topicVerifier: 'passed' | 'failed' | 'not_run';
  };
};

export type QuestionGeneratorCaptureInput = {
  caseId: string;
  questionFamilyId: string;
  sourceBatchId: string;
  capturedAt: string;
  evidenceClass: QuestionGeneratorEvidenceClass;
  sourceEnvironment: QuestionGeneratorPackage['provenance']['sourceEnvironment'];
  applicationCommit: string;
  provider: string;
  schemaVersion: string;
  localeRegistryVersion: string;
  requiredLocales: string[];
  subcategoryId: string | null;
  question: GeneratedQuestion;
  systemSignals: QuestionGeneratorPackage['systemSignals'];
};

export type QuestionGeneratorDataset = {
  datasetId: string;
  version: string;
  parentVersion: string | null;
  evidenceClass: QuestionGeneratorEvidenceClass;
  split: QuestionGeneratorDatasetSplit;
  createdAt: string;
  requiredLocales: string[];
  packages: QuestionGeneratorPackage[];
};

export type QuestionGeneratorReviewAnnotation = {
  caseId: string;
  reviewerRef: string;
  reviewerRole: 'subject_matter_expert' | 'locale_reviewer' | 'independent_adjudicator';
  reviewerQualificationReference: string;
  dimension: QuestionGeneratorReviewDimension;
  locale: string | null;
  rating: QuestionGeneratorReviewRating;
  reviewedAt: string;
  independentOfGenerator: true;
  rationale: string;
  evidenceReference: string | null;
};

export type QuestionGeneratorBlindReviewPacket = {
  packetVersion: 1;
  datasetArtifactSha256: string;
  packets: Array<{
    caseId: string;
    category: string;
    subcategoryId: string | null;
    difficulty: string;
    canonicalLanguage: string;
    answerType: 'MULTIPLE_CHOICE' | 'FREE_TEXT';
    timeLimitSeconds: number;
    canonicalPrompt: string;
    canonicalOptions: Array<{ id: string; text: string }> | null;
    localized: Record<string, {
      prompt: string;
      options: Record<string, string>;
    }>;
  }>;
};

export type QuestionGeneratorIndependentAnswerResponseArtifact = {
  responseVersion: 1;
  datasetArtifactSha256: string;
  blindPacketArtifactSha256: string;
  reviewerRef: string;
  reviewerQualificationReference: string;
  submittedAt: string;
  responses: Array<{
    caseId: string;
    locale: string;
    answerType: 'MULTIPLE_CHOICE' | 'FREE_TEXT';
    selectedOptionId: string | null;
    freeTextAnswer: string | null;
    rationale: string;
    evidenceReference: string | null;
  }>;
};

export type QuestionGeneratorIndependentAnswerCoverageRow = {
  locale: string;
  answerType: 'MULTIPLE_CHOICE' | 'FREE_TEXT';
  applicableCaseCount: number;
  answeredCaseCount: number;
  missingCaseCount: number;
};

export type QuestionGeneratorIndependentAnswerCoverageReport = {
  reportVersion: 1;
  generatedAt: string;
  datasetId: string;
  datasetVersion: string;
  evidenceClass: QuestionGeneratorEvidenceClass;
  split: QuestionGeneratorDatasetSplit;
  datasetArtifactSha256: string;
  blindPacketArtifactSha256: string;
  responseArtifactSha256: string;
  reviewerRef: string;
  reviewerQualificationReference: string;
  submittedAt: string;
  expectedResponseCount: number;
  receivedResponseCount: number;
  missingResponseCount: number;
  coverage: QuestionGeneratorIndependentAnswerCoverageRow[];
  note: string;
};

export type QuestionGeneratorRunManifest = {
  manifestVersion: 1;
  runId: string;
  datasetId: string;
  datasetVersion: string;
  evidenceClass: QuestionGeneratorEvidenceClass;
  split: QuestionGeneratorDatasetSplit;
  datasetSha256: string;
  applicationCommit: string;
  generatorVersion: string;
  provider: string;
  model: string;
  generationPolicyVersion: string;
  schemaVersion: string;
  localeRegistryVersion: string;
  evaluatorVersion: string;
  startedAt: string;
  locales: string[];
  sourceBatches: string[];
  reviewProtocolVersion: string;
  reviewSummary: {
    annotationCount: number;
    annotatedCaseCount: number;
    unannotatedCaseCount: number;
  };
  acceptanceCriteriaVersion: string | null;
  sampleSelection: {
    method: 'natural_distribution' | 'challenge_strata' | 'manual' | 'complete_dataset';
    windowStart: string | null;
    windowEnd: string | null;
  };
  artifacts: Array<{
    fileName: string;
    sha256: string;
    kind: 'review_annotations' | 'metrics_report' | 'adjudication_log' | 'other';
  }>;
};

const EVIDENCE_CLASSES: QuestionGeneratorEvidenceClass[] = [
  'synthetic_fixture',
  'real_development_sample',
  'locked_release_holdout',
  'production_monitoring',
];
const DATASET_SPLITS: QuestionGeneratorDatasetSplit[] = [
  'development',
  'locked_holdout',
  'production_monitoring',
];
const REVIEW_DIMENSIONS: QuestionGeneratorReviewDimension[] = [
  'factual_correctness',
  'answer_key_correctness',
  'single_answer_validity',
  'topic_relevance',
  'difficulty_fit',
  'answerability',
  'multiple_choice_distractors',
  'free_text_rubric',
  'language_naturalness',
  'cross_locale_semantic_equivalence',
  'novelty',
];
const REVIEW_RATINGS: QuestionGeneratorReviewRating[] = [
  'PASS',
  'MINOR_ISSUE',
  'MAJOR_ISSUE',
  'CRITICAL_FAILURE',
  'NOT_APPLICABLE',
];
const LOCALE_REVIEW_DIMENSIONS = new Set<QuestionGeneratorReviewDimension>([
  'language_naturalness',
  'cross_locale_semantic_equivalence',
]);

function record(value: unknown, field: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${field} must be an object`);
  }
  return value as Record<string, unknown>;
}

function exactKeys(value: Record<string, unknown>, expected: string[], field: string): void {
  const actual = Object.keys(value).sort();
  const keys = [...expected].sort();
  if (actual.length !== keys.length || actual.some((key, index) => key !== keys[index])) {
    throw new Error(`${field} must contain exactly: ${keys.join(', ')}`);
  }
}

function requiredString(value: unknown, field: string, maxLength = 512): asserts value is string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > maxLength) {
    throw new Error(`${field} must be a non-empty string no longer than ${maxLength} characters`);
  }
}

function isoTimestamp(value: unknown, field: string): asserts value is string {
  requiredString(value, field, 64);
  const pattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
  if (!pattern.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new Error(`${field} must be a valid timezone-qualified ISO-8601 timestamp`);
  }
}

function uniqueStringArray(value: unknown, field: string): asserts value is string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`${field} must be a non-empty array`);
  }
  const seen = new Set<string>();
  for (const [index, item] of value.entries()) {
    requiredString(item, `${field}[${index}]`, 64);
    if (seen.has(item)) throw new Error(`${field} must not contain duplicates`);
    seen.add(item);
  }
}

function validateLocales(value: unknown, field: string): string[] {
  uniqueStringArray(value, field);
  const locales = value as string[];
  for (const locale of locales) {
    if (!isEnabledLocale(locale)) {
      throw new Error(`${field} contains a locale that is not enabled in the backend registry: ${locale}`);
    }
  }
  return locales;
}

function validateRubric(value: unknown, field: string): Record<string, unknown> {
  const rubric = record(value, field);
  if (!Array.isArray(rubric.requiredConcepts) || rubric.requiredConcepts.length === 0 ||
      rubric.requiredConcepts.some((item) => typeof item !== 'string' || !item.trim())) {
    throw new Error(`${field}.requiredConcepts must be a non-empty array of non-empty strings`);
  }
  if (typeof rubric.acceptEquivalentWording !== 'boolean') {
    throw new Error(`${field}.acceptEquivalentWording must be a boolean`);
  }
  requiredString(rubric.notes, `${field}.notes`, 2000);
  return rubric;
}

function validatePackage(value: unknown, expectedEvidenceClass: QuestionGeneratorEvidenceClass,
  expectedLocales: string[], field: string): QuestionGeneratorPackage {
  const item = record(value, field);
  exactKeys(item, [
    'caseId', 'questionFamilyId', 'sourceBatchId', 'capturedAt', 'evidenceClass',
    'provenance', 'requiredLocales', 'question', 'systemSignals',
  ], field);
  requiredString(item.caseId, `${field}.caseId`, 128);
  requiredString(item.questionFamilyId, `${field}.questionFamilyId`, 128);
  requiredString(item.sourceBatchId, `${field}.sourceBatchId`, 128);
  isoTimestamp(item.capturedAt, `${field}.capturedAt`);
  if (!EVIDENCE_CLASSES.includes(item.evidenceClass as QuestionGeneratorEvidenceClass) ||
      item.evidenceClass !== expectedEvidenceClass) {
    throw new Error(`${field}.evidenceClass must match its dataset evidence class`);
  }

  const provenance = record(item.provenance, `${field}.provenance`);
  exactKeys(provenance, [
    'sourceEnvironment', 'applicationCommit', 'generatorVersion', 'provider', 'model',
    'generationPolicyVersion', 'schemaVersion', 'contentVersion', 'localeRegistryVersion',
  ], `${field}.provenance`);
  if (!['local', 'ci', 'staging', 'production', 'other'].includes(String(provenance.sourceEnvironment))) {
    throw new Error(`${field}.provenance.sourceEnvironment is unsupported`);
  }
  for (const key of [
    'applicationCommit', 'generatorVersion', 'provider', 'model',
    'generationPolicyVersion', 'schemaVersion', 'contentVersion', 'localeRegistryVersion',
  ]) requiredString(provenance[key], `${field}.provenance.${key}`, 256);
  if (!/^[a-f0-9]{40}$/i.test(String(provenance.applicationCommit))) {
    throw new Error(`${field}.provenance.applicationCommit must be a full 40-character commit SHA`);
  }

  const requiredLocales = validateLocales(item.requiredLocales, `${field}.requiredLocales`);
  const expectedSorted = [...expectedLocales].sort();
  const actualSorted = [...requiredLocales].sort();
  if (actualSorted.some((locale) => !expectedSorted.includes(locale))) {
    throw new Error(`${field}.requiredLocales must be a subset of the dataset locale coverage`);
  }

  const question = record(item.question, `${field}.question`);
  const allowedQuestionKeys = [
    'category', 'subcategoryId', 'difficulty', 'canonicalLanguage', 'answerType',
    'canonicalPrompt', 'canonicalOptions', 'answerKey', 'gradingRubric', 'localized',
    'timeLimitSeconds', 'contentFingerprint',
  ];
  const questionKeys = Object.keys(question);
  if (questionKeys.some((key) => !allowedQuestionKeys.includes(key)) ||
      allowedQuestionKeys.filter((key) => key !== 'contentFingerprint').some((key) => !questionKeys.includes(key))) {
    throw new Error(`${field}.question contains missing or unsupported fields`);
  }
  requiredString(question.category, `${field}.question.category`, 64);
  if (question.subcategoryId !== null) requiredString(question.subcategoryId, `${field}.question.subcategoryId`, 128);
  requiredString(question.difficulty, `${field}.question.difficulty`, 32);
  requiredString(question.canonicalLanguage, `${field}.question.canonicalLanguage`, 35);
  if (!isEnabledLocale(question.canonicalLanguage) || !requiredLocales.includes(question.canonicalLanguage)) {
    throw new Error(`${field}.question.canonicalLanguage must be included in the required enabled locales`);
  }
  if (question.answerType !== 'MULTIPLE_CHOICE' && question.answerType !== 'FREE_TEXT') {
    throw new Error(`${field}.question.answerType is unsupported`);
  }
  requiredString(question.canonicalPrompt, `${field}.question.canonicalPrompt`, 2000);
  requiredString(question.answerKey, `${field}.question.answerKey`, 200);
  if (!Number.isSafeInteger(question.timeLimitSeconds) ||
      Number(question.timeLimitSeconds) < 1 || Number(question.timeLimitSeconds) > 300) {
    throw new Error(`${field}.question.timeLimitSeconds must be an integer from 1 to 300`);
  }
  validateRubric(question.gradingRubric, `${field}.question.gradingRubric`);

  let optionIds: string[] = [];
  if (question.answerType === 'MULTIPLE_CHOICE') {
    if (!Array.isArray(question.canonicalOptions) ||
        question.canonicalOptions.length < 2 || question.canonicalOptions.length > 8) {
      throw new Error(`${field}.question.canonicalOptions must contain 2 to 8 options`);
    }
    optionIds = question.canonicalOptions.map((raw, index) => {
      const option = record(raw, `${field}.question.canonicalOptions[${index}]`);
      exactKeys(option, ['id', 'text'], `${field}.question.canonicalOptions[${index}]`);
      requiredString(option.id, `${field}.question.canonicalOptions[${index}].id`, 64);
      requiredString(option.text, `${field}.question.canonicalOptions[${index}].text`, 2000);
      return option.id;
    });
    if (new Set(optionIds).size !== optionIds.length || !optionIds.includes(String(question.answerKey))) {
      throw new Error(`${field}.question.answerKey must identify exactly one canonical option ID`);
    }
  } else if (question.canonicalOptions !== null) {
    throw new Error(`${field}.question.canonicalOptions must be null for FREE_TEXT`);
  }

  const localized = record(question.localized, `${field}.question.localized`);
  const localizedCodes = Object.keys(localized).sort();
  const packageLocales = [...requiredLocales].sort();
  if (localizedCodes.length !== packageLocales.length ||
      localizedCodes.some((locale, index) => locale !== packageLocales[index])) {
    throw new Error(`${field}.question.localized must contain exactly every package-required locale`);
  }
  for (const locale of requiredLocales) {
    const rendering = record(localized[locale], `${field}.question.localized.${locale}`);
    exactKeys(rendering, ['prompt', 'expectedAnswer', 'options', 'gradingRubric'],
      `${field}.question.localized.${locale}`);
    requiredString(rendering.prompt, `${field}.question.localized.${locale}.prompt`, 2000);
    requiredString(rendering.expectedAnswer, `${field}.question.localized.${locale}.expectedAnswer`, 200);
    validateRubric(rendering.gradingRubric, `${field}.question.localized.${locale}.gradingRubric`);
    const localizedOptions = record(rendering.options, `${field}.question.localized.${locale}.options`);
    const localizedIds = Object.keys(localizedOptions).sort();
    const expectedIds = [...optionIds].sort();
    if (localizedIds.length !== expectedIds.length ||
        localizedIds.some((id, index) => id !== expectedIds[index])) {
      throw new Error(`${field}.question.localized.${locale}.options must preserve the canonical option IDs`);
    }
    for (const optionId of optionIds) {
      requiredString(localizedOptions[optionId], `${field}.question.localized.${locale}.options.${optionId}`, 2000);
    }
  }

  const canonicalRendering = record(localized[question.canonicalLanguage], `${field}.question.localized.${question.canonicalLanguage}`);
  if (canonicalRendering.prompt !== question.canonicalPrompt) {
    throw new Error(`${field}.question canonical locale prompt must match canonicalPrompt exactly`);
  }
  if (question.answerType === 'MULTIPLE_CHOICE') {
    const correctOption = (question.canonicalOptions as Array<{ id: string; text: string }>)
      .find((option) => option.id === question.answerKey);
    if (!correctOption || canonicalRendering.expectedAnswer !== correctOption.text) {
      throw new Error(`${field}.question canonical locale expectedAnswer must match the answer-key option`);
    }
    const canonicalLocalizedOptions = record(canonicalRendering.options, `${field}.question.localized.${question.canonicalLanguage}.options`);
    for (const option of question.canonicalOptions as Array<{ id: string; text: string }>) {
      if (canonicalLocalizedOptions[option.id] !== option.text) {
        throw new Error(`${field}.question canonical locale options must match canonicalOptions`);
      }
    }
  } else if (canonicalRendering.expectedAnswer !== question.answerKey) {
    throw new Error(`${field}.question canonical locale expectedAnswer must match the free-text answerKey`);
  }

  if (question.contentFingerprint !== undefined &&
      (typeof question.contentFingerprint !== 'string' ||
       !/^[a-f0-9]{64}$/i.test(question.contentFingerprint) ||
       question.contentFingerprint !== normalizedQuestionFingerprint({
         canonicalLanguage: String(question.canonicalLanguage),
         answerType: String(question.answerType),
         canonicalPrompt: String(question.canonicalPrompt),
         canonicalOptions: question.canonicalOptions,
       }))) {
    throw new Error(`${field}.question.contentFingerprint must match the normalized canonical question content`);
  }

  const signals = record(item.systemSignals, `${field}.systemSignals`);
  exactKeys(signals, ['structuralValidation', 'topicVerifier'], `${field}.systemSignals`);
  for (const key of ['structuralValidation', 'topicVerifier']) {
    if (!['passed', 'failed', 'not_run'].includes(String(signals[key]))) {
      throw new Error(`${field}.systemSignals.${key} is unsupported`);
    }
  }
  return item as unknown as QuestionGeneratorPackage;
}

function expectedSplitForEvidence(evidenceClass: QuestionGeneratorEvidenceClass): QuestionGeneratorDatasetSplit {
  if (evidenceClass === 'locked_release_holdout') return 'locked_holdout';
  if (evidenceClass === 'production_monitoring') return 'production_monitoring';
  return 'development';
}

export function captureQuestionGeneratorPackage(
  input: QuestionGeneratorCaptureInput,
): QuestionGeneratorPackage {
  const requiredLocales = validateLocales(input.requiredLocales, 'capture.requiredLocales');
  const localizedSource = record(input.question.localized, 'question.localized');
  const actualLocales = Object.keys(localizedSource).sort();
  const expectedLocales = [...requiredLocales].sort();
  if (actualLocales.length !== expectedLocales.length ||
      actualLocales.some((locale, index) => locale !== expectedLocales[index])) {
    throw new Error('capture question localized entries must exactly match requiredLocales');
  }
  const localized: Record<string, QuestionGeneratorLocalizedRendering> = {};
  for (const locale of requiredLocales) {
    const rendering = record(localizedSource[locale], 'question.localized.' + locale);
    localized[locale] = {
      prompt: rendering.prompt as string,
      expectedAnswer: rendering.expectedAnswer as string,
      options: record(rendering.options, 'question.localized.' + locale + '.options') as Record<string, string>,
      gradingRubric: record(rendering.gradingRubric, 'question.localized.' + locale + '.gradingRubric'),
    };
  }

  const captured: QuestionGeneratorPackage = {
    caseId: input.caseId,
    questionFamilyId: input.questionFamilyId,
    sourceBatchId: input.sourceBatchId,
    capturedAt: input.capturedAt,
    evidenceClass: input.evidenceClass,
    provenance: {
      sourceEnvironment: input.sourceEnvironment,
      applicationCommit: input.applicationCommit,
      generatorVersion: input.question.generatorVersion ?? '',
      provider: input.provider,
      model: input.question.modelVersion ?? '',
      generationPolicyVersion: input.question.generationPolicyVersion ?? '',
      schemaVersion: input.schemaVersion,
      contentVersion: input.question.contentVersion,
      localeRegistryVersion: input.localeRegistryVersion,
    },
    requiredLocales,
    question: {
      category: input.question.category,
      subcategoryId: input.subcategoryId,
      difficulty: input.question.difficulty,
      canonicalLanguage: input.question.canonicalLanguage,
      answerType: input.question.answerType,
      canonicalPrompt: input.question.canonicalPrompt,
      canonicalOptions: input.question.canonicalOptions,
      answerKey: input.question.answerKey,
      gradingRubric: record(input.question.gradingRubric, 'question.gradingRubric'),
      localized,
      timeLimitSeconds: input.question.timeLimitSeconds,
      ...(input.question.contentFingerprint
        ? { contentFingerprint: input.question.contentFingerprint }
        : {}),
    },
    systemSignals: input.systemSignals,
  };
  return validatePackage(captured, input.evidenceClass, requiredLocales, 'captured package');
}

export function validateQuestionGeneratorDataset(input: unknown): QuestionGeneratorDataset {
  const dataset = record(input, 'Dataset');
  exactKeys(dataset, [
    'datasetId', 'version', 'parentVersion', 'evidenceClass', 'split',
    'createdAt', 'requiredLocales', 'packages',
  ], 'Dataset');
  requiredString(dataset.datasetId, 'dataset.datasetId', 128);
  requiredString(dataset.version, 'dataset.version', 64);
  if (dataset.parentVersion !== null) requiredString(dataset.parentVersion, 'dataset.parentVersion', 64);
  if (!EVIDENCE_CLASSES.includes(dataset.evidenceClass as QuestionGeneratorEvidenceClass)) {
    throw new Error('dataset.evidenceClass is unsupported');
  }
  if (!DATASET_SPLITS.includes(dataset.split as QuestionGeneratorDatasetSplit) ||
      dataset.split !== expectedSplitForEvidence(dataset.evidenceClass as QuestionGeneratorEvidenceClass)) {
    throw new Error('dataset.split does not match its evidence class');
  }
  isoTimestamp(dataset.createdAt, 'dataset.createdAt');
  const locales = validateLocales(dataset.requiredLocales, 'dataset.requiredLocales');
  if (!Array.isArray(dataset.packages) || dataset.packages.length === 0) {
    throw new Error('dataset.packages must be a non-empty array');
  }
  const caseIds = new Set<string>();
  const packages = dataset.packages.map((item, index) => {
    const validated = validatePackage(item, dataset.evidenceClass as QuestionGeneratorEvidenceClass,
      locales, `dataset.packages[${index}]`);
    if (caseIds.has(validated.caseId)) throw new Error('dataset package caseIds must be unique');
    caseIds.add(validated.caseId);
    return validated;
  });
  const coveredLocales = [...new Set(packages.flatMap((item) => item.requiredLocales))].sort();
  const declaredLocales = [...locales].sort();
  if (coveredLocales.length !== declaredLocales.length ||
      coveredLocales.some((locale, index) => locale !== declaredLocales[index])) {
    throw new Error('dataset.requiredLocales must equal the union of package locale coverage');
  }
  const provenanceKeys = [
    'applicationCommit', 'generatorVersion', 'provider', 'model',
    'generationPolicyVersion', 'schemaVersion', 'contentVersion', 'localeRegistryVersion',
  ] as const;
  const baseline = packages[0].provenance;
  for (const item of packages.slice(1)) {
    for (const key of provenanceKeys) {
      if (item.provenance[key] !== baseline[key]) {
        throw new Error(`dataset packages must not mix provenance configuration: ${key}`);
      }
    }
  }
  return { ...dataset, requiredLocales: locales, packages } as unknown as QuestionGeneratorDataset;
}

export function validateQuestionGeneratorFamilySplitIsolation(
  datasets: QuestionGeneratorDataset[],
): void {
  const familySplits = new Map<string, QuestionGeneratorDatasetSplit>();
  for (const dataset of datasets) {
    const validated = validateQuestionGeneratorDataset(dataset);
    for (const item of validated.packages) {
      const previous = familySplits.get(item.questionFamilyId);
      if (previous && previous !== validated.split) {
        throw new Error(`Question family ${item.questionFamilyId} appears in multiple dataset splits`);
      }
      familySplits.set(item.questionFamilyId, validated.split);
    }
  }
}

export function validateQuestionGeneratorReview(
  input: unknown,
  knownCaseIds: ReadonlySet<string>,
): QuestionGeneratorReviewAnnotation {
  const review = record(input, 'Review annotation');
  exactKeys(review, [
    'caseId', 'reviewerRef', 'reviewerRole', 'reviewerQualificationReference', 'dimension', 'locale', 'rating',
    'reviewedAt', 'independentOfGenerator', 'rationale', 'evidenceReference',
  ], 'Review annotation');
  requiredString(review.caseId, 'review.caseId', 128);
  if (!knownCaseIds.has(review.caseId)) throw new Error('review.caseId does not exist in the dataset');
  requiredString(review.reviewerRef, 'review.reviewerRef', 128);
  requiredString(review.reviewerQualificationReference, 'review.reviewerQualificationReference', 512);
  if (!['subject_matter_expert', 'locale_reviewer', 'independent_adjudicator'].includes(String(review.reviewerRole))) {
    throw new Error('review.reviewerRole is unsupported');
  }
  if (!REVIEW_DIMENSIONS.includes(review.dimension as QuestionGeneratorReviewDimension)) {
    throw new Error('review.dimension is unsupported');
  }
  if (!REVIEW_RATINGS.includes(review.rating as QuestionGeneratorReviewRating)) {
    throw new Error('review.rating is unsupported');
  }
  if (review.independentOfGenerator !== true) {
    throw new Error('review must be independent of the generator and its verifier');
  }
  if (LOCALE_REVIEW_DIMENSIONS.has(review.dimension as QuestionGeneratorReviewDimension)) {
    if (typeof review.locale !== 'string' || !isEnabledLocale(review.locale)) {
      throw new Error('locale review dimensions require an enabled locale');
    }
    if (review.reviewerRole !== 'locale_reviewer' && review.reviewerRole !== 'independent_adjudicator') {
      throw new Error('locale review dimensions require a locale reviewer or independent adjudicator');
    }
  } else {
    if (review.locale !== null) {
      throw new Error('non-locale review dimensions must use locale: null');
    }
    if (review.reviewerRole !== 'subject_matter_expert' && review.reviewerRole !== 'independent_adjudicator') {
      throw new Error('subject-matter review dimensions require a subject-matter expert or independent adjudicator');
    }
  }
  isoTimestamp(review.reviewedAt, 'review.reviewedAt');
  requiredString(review.rationale, 'review.rationale', 4000);
  if (review.evidenceReference !== null) requiredString(review.evidenceReference, 'review.evidenceReference', 512);
  return review as unknown as QuestionGeneratorReviewAnnotation;
}

export function summarizeQuestionGeneratorReviews(
  dataset: QuestionGeneratorDataset,
  annotations: QuestionGeneratorReviewAnnotation[],
): {
  packageCount: number;
  annotatedCaseCount: number;
  unannotatedCaseCount: number;
  annotationCount: number;
  byDimension: Record<string, { caseCount: number } & Record<QuestionGeneratorReviewRating, number>>;
} {
  const validated = validateQuestionGeneratorDataset(dataset);
  const knownCaseIds = new Set(validated.packages.map((item) => item.caseId));
  const byDimension: Record<string, { caseCount: number } & Record<QuestionGeneratorReviewRating, number>> = {};
  const dimensionCaseIds = new Map<string, Set<string>>();
  const reviewedCases = new Set<string>();
  for (const raw of annotations) {
    const annotation = validateQuestionGeneratorReview(raw, knownCaseIds);
    reviewedCases.add(annotation.caseId);
    byDimension[annotation.dimension] ??= {
      caseCount: 0,
      PASS: 0, MINOR_ISSUE: 0, MAJOR_ISSUE: 0, CRITICAL_FAILURE: 0, NOT_APPLICABLE: 0,
    };
    const dimensionCases = dimensionCaseIds.get(annotation.dimension) ?? new Set<string>();
    dimensionCases.add(annotation.caseId);
    dimensionCaseIds.set(annotation.dimension, dimensionCases);
    byDimension[annotation.dimension].caseCount = dimensionCases.size;
    byDimension[annotation.dimension][annotation.rating] += 1;
  }
  return {
    packageCount: validated.packages.length,
    annotatedCaseCount: reviewedCases.size,
    unannotatedCaseCount: validated.packages.length - reviewedCases.size,
    annotationCount: annotations.length,
    byDimension,
  };
}

export function sha256Hex(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

export function validateQuestionGeneratorRunManifest(
  input: unknown,
  expected: {
    dataset: QuestionGeneratorDataset;
    datasetContent: string | Buffer;
  },
): QuestionGeneratorRunManifest {
  const manifest = record(input, 'Run manifest');
  exactKeys(manifest, [
    'manifestVersion', 'runId', 'datasetId', 'datasetVersion', 'evidenceClass',
    'split', 'datasetSha256', 'applicationCommit', 'generatorVersion', 'provider',
    'model', 'generationPolicyVersion', 'schemaVersion', 'localeRegistryVersion',
    'evaluatorVersion', 'startedAt', 'locales', 'sourceBatches',
    'reviewProtocolVersion', 'reviewSummary', 'acceptanceCriteriaVersion',
    'sampleSelection', 'artifacts',
  ], 'Run manifest');
  if (manifest.manifestVersion !== 1) throw new Error('manifest.manifestVersion must be 1');
  const dataset = validateQuestionGeneratorDataset(expected.dataset);
  for (const key of ['runId', 'datasetId', 'datasetVersion', 'applicationCommit',
    'generatorVersion', 'provider', 'model', 'generationPolicyVersion',
    'schemaVersion', 'localeRegistryVersion', 'evaluatorVersion', 'reviewProtocolVersion']) {
    requiredString(manifest[key], `manifest.${key}`, 256);
  }
  if (!/^[a-f0-9]{40}$/i.test(String(manifest.applicationCommit))) {
    throw new Error('manifest.applicationCommit must be a full 40-character commit SHA');
  }
  if (manifest.datasetId !== dataset.datasetId || manifest.datasetVersion !== dataset.version ||
      manifest.evidenceClass !== dataset.evidenceClass || manifest.split !== dataset.split) {
    throw new Error('Run manifest dataset identity/evidence class/split does not match the validated dataset');
  }
  const provenance = dataset.packages[0].provenance;
  const manifestProvenance: Record<string, unknown> = {
    applicationCommit: manifest.applicationCommit,
    generatorVersion: manifest.generatorVersion,
    provider: manifest.provider,
    model: manifest.model,
    generationPolicyVersion: manifest.generationPolicyVersion,
    schemaVersion: manifest.schemaVersion,
    localeRegistryVersion: manifest.localeRegistryVersion,
  };
  for (const key of Object.keys(manifestProvenance)) {
    if (manifestProvenance[key] !== provenance[key as keyof typeof provenance]) {
      throw new Error(`Run manifest provenance does not match dataset packages: ${key}`);
    }
  }
  if (typeof manifest.datasetSha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(manifest.datasetSha256) ||
      manifest.datasetSha256 !== sha256Hex(expected.datasetContent)) {
    throw new Error('Run manifest datasetSha256 does not match the exact dataset artifact bytes');
  }
  isoTimestamp(manifest.startedAt, 'manifest.startedAt');
  const locales = validateLocales(manifest.locales, 'manifest.locales');
  const expectedLocales = [...dataset.requiredLocales].sort();
  const actualLocales = [...locales].sort();
  if (actualLocales.length !== expectedLocales.length ||
      actualLocales.some((locale, index) => locale !== expectedLocales[index])) {
    throw new Error('manifest.locales must exactly match dataset locale coverage');
  }
  uniqueStringArray(manifest.sourceBatches, 'manifest.sourceBatches');
  const expectedBatches = [...new Set(dataset.packages.map((item) => item.sourceBatchId))].sort();
  const actualBatches = [...(manifest.sourceBatches as string[])].sort();
  if (actualBatches.length !== expectedBatches.length ||
      actualBatches.some((batch, index) => batch !== expectedBatches[index])) {
    throw new Error('manifest.sourceBatches must exactly match dataset source batches');
  }
  const reviewSummary = record(manifest.reviewSummary, 'manifest.reviewSummary');
  exactKeys(reviewSummary, ['annotationCount', 'annotatedCaseCount', 'unannotatedCaseCount'], 'manifest.reviewSummary');
  for (const key of ['annotationCount', 'annotatedCaseCount', 'unannotatedCaseCount']) {
    if (!Number.isSafeInteger(reviewSummary[key]) || Number(reviewSummary[key]) < 0) {
      throw new Error('manifest.reviewSummary counts must be non-negative integers');
    }
  }
  if (Number(reviewSummary.annotatedCaseCount) + Number(reviewSummary.unannotatedCaseCount) !== dataset.packages.length) {
    throw new Error('manifest.reviewSummary case counts must sum to the dataset package count');
  }
  if (manifest.acceptanceCriteriaVersion !== null) {
    requiredString(manifest.acceptanceCriteriaVersion, 'manifest.acceptanceCriteriaVersion', 128);
  }
  const sampleSelection = record(manifest.sampleSelection, 'manifest.sampleSelection');
  exactKeys(sampleSelection, ['method', 'windowStart', 'windowEnd'], 'manifest.sampleSelection');
  if (!['natural_distribution', 'challenge_strata', 'manual', 'complete_dataset'].includes(String(sampleSelection.method))) {
    throw new Error('manifest.sampleSelection.method is unsupported');
  }
  if (sampleSelection.windowStart !== null) isoTimestamp(sampleSelection.windowStart, 'manifest.sampleSelection.windowStart');
  if (sampleSelection.windowEnd !== null) isoTimestamp(sampleSelection.windowEnd, 'manifest.sampleSelection.windowEnd');
  if (sampleSelection.windowStart !== null && sampleSelection.windowEnd !== null &&
      Date.parse(String(sampleSelection.windowStart)) > Date.parse(String(sampleSelection.windowEnd))) {
    throw new Error('manifest.sampleSelection windowStart must not be after windowEnd');
  }
  if (!Array.isArray(manifest.artifacts) || manifest.artifacts.length === 0) {
    throw new Error('manifest.artifacts must contain at least one output artifact');
  }
  for (const [index, rawArtifact] of manifest.artifacts.entries()) {
    const artifact = record(rawArtifact, 'manifest.artifacts[' + index + ']');
    exactKeys(artifact, ['fileName', 'sha256', 'kind'], 'manifest.artifacts[' + index + ']');
    requiredString(artifact.fileName, 'manifest.artifacts[' + index + '].fileName', 255);
    if (String(artifact.fileName).includes('/') || String(artifact.fileName).includes(String.fromCharCode(92))) {
      throw new Error('manifest.artifacts[' + index + '].fileName must be a file name, not a path');
    }
    if (typeof artifact.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(artifact.sha256)) {
      throw new Error('manifest.artifacts[' + index + '].sha256 must be a lowercase SHA-256 digest');
    }
    if (!['review_annotations', 'metrics_report', 'adjudication_log', 'other'].includes(String(artifact.kind))) {
      throw new Error('manifest.artifacts[' + index + '].kind is unsupported');
    }
  }
  return manifest as unknown as QuestionGeneratorRunManifest;
}


export type QuestionGeneratorAdjudication = {
  caseId: string;
  dimension: QuestionGeneratorReviewDimension;
  locale: string | null;
  reviewerRefs: string[];
  adjudicatorRef: string;
  adjudicatorQualificationReference: string;
  rating: Exclude<QuestionGeneratorReviewRating, 'NOT_APPLICABLE'>;
  decidedAt: string;
  independentOfGenerator: true;
  rationale: string;
  evidenceReference: string | null;
};

export type QuestionGeneratorReviewReportRow = {
  dimension: QuestionGeneratorReviewDimension;
  locale: string | null;
  applicableCaseCount: number;
  reviewedCaseCount: number;
  unreviewedCaseCount: number;
  annotationCount: number;
  distinctReviewerCount: number;
  ratings: Record<QuestionGeneratorReviewRating, { annotationCount: number; caseCount: number }>;
  disagreementCaseCount: number;
  adjudicatedDisagreementCaseCount: number;
  unresolvedDisagreementCaseCount: number;
};

export type QuestionGeneratorReviewReport = {
  reportVersion: 1;
  generatedAt: string;
  datasetId: string;
  datasetVersion: string;
  evidenceClass: QuestionGeneratorEvidenceClass;
  split: QuestionGeneratorDatasetSplit;
  datasetArtifactSha256: string;
  packageCount: number;
  annotationCount: number;
  adjudicationCount: number;
  coverage: QuestionGeneratorReviewReportRow[];
  note: string;
};

function reviewScopeKey(caseId: string, dimension: string, locale: string | null): string {
  return JSON.stringify([caseId, dimension, locale]);
}

export function validateQuestionGeneratorAdjudication(
  input: unknown,
  datasetInput: QuestionGeneratorDataset,
  annotationsInput: QuestionGeneratorReviewAnnotation[],
): QuestionGeneratorAdjudication {
  const adjudication = record(input, 'Adjudication');
  exactKeys(adjudication, [
    'caseId', 'dimension', 'locale', 'reviewerRefs', 'adjudicatorRef',
    'adjudicatorQualificationReference', 'rating', 'decidedAt', 'independentOfGenerator', 'rationale', 'evidenceReference',
  ], 'Adjudication');
  const dataset = validateQuestionGeneratorDataset(datasetInput);
  requiredString(adjudication.caseId, 'adjudication.caseId', 128);
  const questionPackage = dataset.packages.find((item) => item.caseId === adjudication.caseId);
  if (!questionPackage) throw new Error('adjudication.caseId does not exist in the dataset');
  if (!REVIEW_DIMENSIONS.includes(adjudication.dimension as QuestionGeneratorReviewDimension)) {
    throw new Error('adjudication.dimension is unsupported');
  }
  const dimension = adjudication.dimension as QuestionGeneratorReviewDimension;
  if (LOCALE_REVIEW_DIMENSIONS.has(dimension)) {
    if (typeof adjudication.locale !== 'string' || !questionPackage.requiredLocales.includes(adjudication.locale)) {
      throw new Error('locale adjudication must target a locale required by the question package');
    }
  } else if (adjudication.locale !== null) {
    throw new Error('non-locale adjudications must use locale: null');
  }
  if (!Array.isArray(adjudication.reviewerRefs) || adjudication.reviewerRefs.length < 2) {
    throw new Error('adjudication.reviewerRefs must contain at least two reviewers');
  }
  const reviewerRefs = adjudication.reviewerRefs as unknown[];
  const normalizedRefs: string[] = [];
  for (const [index, value] of reviewerRefs.entries()) {
    requiredString(value, `adjudication.reviewerRefs[${index}]`, 128);
    if (normalizedRefs.includes(value)) throw new Error('adjudication.reviewerRefs must be unique');
    normalizedRefs.push(value);
  }
  requiredString(adjudication.adjudicatorRef, 'adjudication.adjudicatorRef', 128);
  requiredString(adjudication.adjudicatorQualificationReference, 'adjudication.adjudicatorQualificationReference', 512);
  if (normalizedRefs.includes(String(adjudication.adjudicatorRef))) {
    throw new Error('adjudicator must be independent of the reviewers whose disagreement is resolved');
  }
  if (!REVIEW_RATINGS.includes(adjudication.rating as QuestionGeneratorReviewRating) ||
      adjudication.rating === 'NOT_APPLICABLE') {
    throw new Error('adjudication.rating must be a substantive review rating');
  }
  if (adjudication.independentOfGenerator !== true) {
    throw new Error('adjudication must be independent of the generator and its verifier');
  }
  isoTimestamp(adjudication.decidedAt, 'adjudication.decidedAt');
  requiredString(adjudication.rationale, 'adjudication.rationale', 4000);
  if (adjudication.evidenceReference !== null) {
    requiredString(adjudication.evidenceReference, 'adjudication.evidenceReference', 512);
  }

  const knownCaseIds = new Set(dataset.packages.map((item) => item.caseId));
  const scopedAnnotations = annotationsInput.map((item) =>
    validateQuestionGeneratorReview(item, knownCaseIds))
    .filter((item) => item.caseId === adjudication.caseId &&
      item.dimension === dimension && item.locale === adjudication.locale);
  const conflictingRatings = new Set(scopedAnnotations.map((item) => item.rating));
  const expectedReviewers = [...new Set(scopedAnnotations.map((item) => item.reviewerRef))].sort();
  const actualReviewers = [...normalizedRefs].sort();
  if (conflictingRatings.size < 2 || expectedReviewers.length < 2) {
    throw new Error('adjudication requires at least two independent reviewers with conflicting ratings');
  }
  if (actualReviewers.length !== expectedReviewers.length ||
      actualReviewers.some((reviewer, index) => reviewer !== expectedReviewers[index])) {
    throw new Error('adjudication.reviewerRefs must exactly match the reviewers in the disagreement');
  }
  return adjudication as unknown as QuestionGeneratorAdjudication;
}

export function buildQuestionGeneratorReviewReport(input: {
  dataset: QuestionGeneratorDataset;
  datasetArtifactSha256: string;
  annotations: QuestionGeneratorReviewAnnotation[];
  adjudications: QuestionGeneratorAdjudication[];
  generatedAt: string;
}): QuestionGeneratorReviewReport {
  const dataset = validateQuestionGeneratorDataset(input.dataset);
  if (!/^[a-f0-9]{64}$/.test(input.datasetArtifactSha256)) {
    throw new Error('report.datasetArtifactSha256 must be a lowercase SHA-256 digest');
  }
  isoTimestamp(input.generatedAt, 'report.generatedAt');
  const knownCaseIds = new Set(dataset.packages.map((item) => item.caseId));
  const annotations = input.annotations.map((item) =>
    validateQuestionGeneratorReview(item, knownCaseIds));
  const annotationKeys = new Set<string>();
  for (const annotation of annotations) {
    const questionPackage = dataset.packages.find((item) => item.caseId === annotation.caseId)!;
    if (annotation.locale !== null && !questionPackage.requiredLocales.includes(annotation.locale)) {
      throw new Error('review.locale is not required by its question package');
    }
    const identity = JSON.stringify([
      annotation.caseId, annotation.reviewerRef, annotation.dimension, annotation.locale,
    ]);
    if (annotationKeys.has(identity)) {
      throw new Error('duplicate review annotation for the same case, reviewer, dimension, and locale');
    }
    annotationKeys.add(identity);
  }

  const adjudications = input.adjudications.map((item) =>
    validateQuestionGeneratorAdjudication(item, dataset, annotations));
  const adjudicationKeys = new Set<string>();
  for (const adjudication of adjudications) {
    const key = reviewScopeKey(adjudication.caseId, adjudication.dimension, adjudication.locale);
    if (adjudicationKeys.has(key)) throw new Error('duplicate adjudication for the same case, dimension, and locale');
    adjudicationKeys.add(key);
  }

  const coverage: QuestionGeneratorReviewReportRow[] = [];
  for (const dimension of REVIEW_DIMENSIONS) {
    const localeRows: Array<string | null> = LOCALE_REVIEW_DIMENSIONS.has(dimension)
      ? dataset.requiredLocales
      : [null];
    for (const locale of localeRows) {
      const applicablePackages = dataset.packages.filter((item) => {
        if (dimension === 'multiple_choice_distractors' && item.question.answerType !== 'MULTIPLE_CHOICE') return false;
        if (dimension === 'free_text_rubric' && item.question.answerType !== 'FREE_TEXT') return false;
        if (locale !== null && !item.requiredLocales.includes(locale)) return false;
        return true;
      });
      const applicableIds = new Set(applicablePackages.map((item) => item.caseId));
      const scoped = annotations.filter((item) =>
        item.dimension === dimension && item.locale === locale && applicableIds.has(item.caseId));
      const reviewedIds = new Set(scoped.map((item) => item.caseId));
      const caseRatings = new Map<string, Set<QuestionGeneratorReviewRating>>();
      const ratingCases = new Map<QuestionGeneratorReviewRating, Set<string>>();
      const ratings = {
        PASS: { annotationCount: 0, caseCount: 0 },
        MINOR_ISSUE: { annotationCount: 0, caseCount: 0 },
        MAJOR_ISSUE: { annotationCount: 0, caseCount: 0 },
        CRITICAL_FAILURE: { annotationCount: 0, caseCount: 0 },
        NOT_APPLICABLE: { annotationCount: 0, caseCount: 0 },
      };
      const reviewers = new Set<string>();
      for (const annotation of scoped) {
        reviewers.add(annotation.reviewerRef);
        ratings[annotation.rating].annotationCount += 1;
        const ratedCases = ratingCases.get(annotation.rating) ?? new Set<string>();
        ratedCases.add(annotation.caseId);
        ratingCases.set(annotation.rating, ratedCases);
        const caseRatingSet = caseRatings.get(annotation.caseId) ?? new Set<QuestionGeneratorReviewRating>();
        caseRatingSet.add(annotation.rating);
        caseRatings.set(annotation.caseId, caseRatingSet);
      }
      for (const rating of REVIEW_RATINGS) ratings[rating].caseCount = ratingCases.get(rating)?.size ?? 0;
      const disagreements = [...caseRatings.entries()]
        .filter(([, caseRatingSet]) => caseRatingSet.size > 1)
        .map(([caseId]) => caseId);
      const adjudicatedDisagreements = disagreements.filter((caseId) =>
        adjudicationKeys.has(reviewScopeKey(caseId, dimension, locale)));
      coverage.push({
        dimension,
        locale,
        applicableCaseCount: applicablePackages.length,
        reviewedCaseCount: reviewedIds.size,
        unreviewedCaseCount: applicablePackages.length - reviewedIds.size,
        annotationCount: scoped.length,
        distinctReviewerCount: reviewers.size,
        ratings,
        disagreementCaseCount: disagreements.length,
        adjudicatedDisagreementCaseCount: adjudicatedDisagreements.length,
        unresolvedDisagreementCaseCount: disagreements.length - adjudicatedDisagreements.length,
      });
    }
  }

  return {
    reportVersion: 1,
    generatedAt: input.generatedAt,
    datasetId: dataset.datasetId,
    datasetVersion: dataset.version,
    evidenceClass: dataset.evidenceClass,
    split: dataset.split,
    datasetArtifactSha256: input.datasetArtifactSha256,
    packageCount: dataset.packages.length,
    annotationCount: annotations.length,
    adjudicationCount: adjudications.length,
    coverage,
    note: 'Descriptive review coverage and disagreement accounting only; no content-quality score, acceptance threshold, or release decision is inferred.',
  };
}

export function buildQuestionGeneratorBlindReviewPacket(input: {
  dataset: QuestionGeneratorDataset;
  datasetArtifactSha256: string;
}): QuestionGeneratorBlindReviewPacket {
  const dataset = validateQuestionGeneratorDataset(input.dataset);
  if (!/^[a-f0-9]{64}$/.test(input.datasetArtifactSha256)) {
    throw new Error('blindReview.datasetArtifactSha256 must be a lowercase SHA-256 digest');
  }

  return {
    packetVersion: 1,
    datasetArtifactSha256: input.datasetArtifactSha256,
    packets: dataset.packages.map((item) => {
      const question = item.question;
      const localized: QuestionGeneratorBlindReviewPacket['packets'][number]['localized'] = {};
      for (const locale of item.requiredLocales) {
        const rendering = question.localized[locale];
        localized[locale] = {
          prompt: rendering.prompt,
          options: { ...rendering.options },
        };
      }
      return {
        caseId: item.caseId,
        category: question.category,
        subcategoryId: question.subcategoryId,
        difficulty: question.difficulty,
        canonicalLanguage: question.canonicalLanguage,
        answerType: question.answerType,
        timeLimitSeconds: question.timeLimitSeconds,
        canonicalPrompt: question.canonicalPrompt,
        canonicalOptions: question.canonicalOptions?.map((option) => ({
          id: option.id,
          text: option.text,
        })) ?? null,
        localized,
      };
    }),
  };
}

export function validateQuestionGeneratorIndependentAnswerResponseArtifact(
  input: unknown,
  packet: QuestionGeneratorBlindReviewPacket,
  expectedBlindPacketArtifactSha256: string,
): QuestionGeneratorIndependentAnswerResponseArtifact {
  const artifact = record(input, 'Independent answer response artifact');
  exactKeys(artifact, [
    'responseVersion', 'datasetArtifactSha256', 'blindPacketArtifactSha256',
    'reviewerRef', 'reviewerQualificationReference', 'submittedAt', 'responses',
  ], 'Independent answer response artifact');
  if (artifact.responseVersion !== 1) {
    throw new Error('independentAnswer.responseVersion is unsupported');
  }
  if (typeof artifact.datasetArtifactSha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(artifact.datasetArtifactSha256)) {
    throw new Error('independentAnswer.datasetArtifactSha256 must be a lowercase SHA-256 digest');
  }
  if (artifact.datasetArtifactSha256 !== packet.datasetArtifactSha256) {
    throw new Error('independentAnswer.datasetArtifactSha256 must match the blind packet dataset digest');
  }
  if (typeof artifact.blindPacketArtifactSha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(artifact.blindPacketArtifactSha256)) {
    throw new Error('independentAnswer.blindPacketArtifactSha256 must be a lowercase SHA-256 digest');
  }
  if (!/^[a-f0-9]{64}$/.test(expectedBlindPacketArtifactSha256)) {
    throw new Error('expectedBlindPacketArtifactSha256 must be a lowercase SHA-256 digest');
  }
  if (artifact.blindPacketArtifactSha256 !== expectedBlindPacketArtifactSha256) {
    throw new Error('independentAnswer.blindPacketArtifactSha256 must match the exact blind packet artifact bytes');
  }
  requiredString(artifact.reviewerRef, 'independentAnswer.reviewerRef', 128);
  requiredString(artifact.reviewerQualificationReference, 'independentAnswer.reviewerQualificationReference', 512);
  isoTimestamp(artifact.submittedAt, 'independentAnswer.submittedAt');
  if (!Array.isArray(packet.packets) || packet.packets.length === 0) {
    throw new Error('independentAnswer.packet must contain at least one case');
  }
  const packetCases = new Map<string, QuestionGeneratorBlindReviewPacket['packets'][number]>();
  for (const item of packet.packets) {
    if (packetCases.has(item.caseId)) {
      throw new Error('independentAnswer.packet caseIds must be unique');
    }
    packetCases.set(item.caseId, item);
  }
  if (!Array.isArray(artifact.responses) || artifact.responses.length === 0) {
    throw new Error('independentAnswer.responses must be a non-empty array');
  }
  const seen = new Set<string>();
  const responses = artifact.responses.map((raw, index) => {
    const field = `independentAnswer.responses[${index}]`;
    const response = record(raw, field);
    exactKeys(response, [
      'caseId', 'locale', 'answerType', 'selectedOptionId',
      'freeTextAnswer', 'rationale', 'evidenceReference',
    ], field);
    requiredString(response.caseId, `${field}.caseId`, 128);
    const questionPacket = packetCases.get(response.caseId);
    if (!questionPacket) throw new Error(`${field}.caseId does not exist in the blind packet`);
    requiredString(response.locale, `${field}.locale`, 35);
    if (!isEnabledLocale(response.locale) ||
        !Object.prototype.hasOwnProperty.call(questionPacket.localized, response.locale)) {
      throw new Error(`${field}.locale is not included in the blind packet case`);
    }
    if (response.answerType !== questionPacket.answerType) {
      throw new Error(`${field}.answerType must match the blind packet case`);
    }
    const identity = JSON.stringify([response.caseId, response.locale]);
    if (seen.has(identity)) {
      throw new Error('independentAnswer.responses must not duplicate a case and locale');
    }
    seen.add(identity);
    if (response.answerType === 'MULTIPLE_CHOICE') {
      requiredString(response.selectedOptionId, `${field}.selectedOptionId`, 64);
      if (response.freeTextAnswer !== null) {
        throw new Error(`${field}.freeTextAnswer must be null for MULTIPLE_CHOICE`);
      }
      const optionIds = Object.keys(questionPacket.localized[response.locale].options);
      if (!optionIds.includes(response.selectedOptionId)) {
        throw new Error(`${field}.selectedOptionId must identify an option shown in the blind packet`);
      }
    } else if (response.answerType === 'FREE_TEXT') {
      if (response.selectedOptionId !== null) {
        throw new Error(`${field}.selectedOptionId must be null for FREE_TEXT`);
      }
      requiredString(response.freeTextAnswer, `${field}.freeTextAnswer`, 4000);
    } else {
      throw new Error(`${field}.answerType is unsupported`);
    }
    requiredString(response.rationale, `${field}.rationale`, 4000);
    if (response.evidenceReference !== null) {
      requiredString(response.evidenceReference, `${field}.evidenceReference`, 512);
    }
    return response as unknown as QuestionGeneratorIndependentAnswerResponseArtifact['responses'][number];
  });
  return {
    responseVersion: 1,
    datasetArtifactSha256: artifact.datasetArtifactSha256,
    blindPacketArtifactSha256: artifact.blindPacketArtifactSha256,
    reviewerRef: artifact.reviewerRef,
    reviewerQualificationReference: artifact.reviewerQualificationReference,
    submittedAt: artifact.submittedAt,
    responses,
  };
}

export function buildQuestionGeneratorIndependentAnswerCoverageReport(input: {
  dataset: QuestionGeneratorDataset;
  datasetArtifactSha256: string;
  blindPacketArtifactSha256: string;
  responseArtifactSha256: string;
  responseArtifact: unknown;
  generatedAt: string;
}): QuestionGeneratorIndependentAnswerCoverageReport {
  const dataset = validateQuestionGeneratorDataset(input.dataset);
  for (const [field, digest] of [
    ['datasetArtifactSha256', input.datasetArtifactSha256],
    ['blindPacketArtifactSha256', input.blindPacketArtifactSha256],
    ['responseArtifactSha256', input.responseArtifactSha256],
  ] as const) {
    if (!/^[a-f0-9]{64}$/.test(digest)) {
      throw new Error(`independentAnswerReport.${field} must be a lowercase SHA-256 digest`);
    }
  }
  if (!/^[a-f0-9]{64}$/.test(input.datasetArtifactSha256)) {
    throw new Error('independentAnswerReport.datasetArtifactSha256 must be a lowercase SHA-256 digest');
  }
  isoTimestamp(input.generatedAt, 'independentAnswerReport.generatedAt');
  const packet = buildQuestionGeneratorBlindReviewPacket({
    dataset,
    datasetArtifactSha256: input.datasetArtifactSha256,
  });
  const response = validateQuestionGeneratorIndependentAnswerResponseArtifact(
    input.responseArtifact,
    packet,
    input.blindPacketArtifactSha256,
  );
  const expected = new Map<string, { locale: string; answerType: 'MULTIPLE_CHOICE' | 'FREE_TEXT' }>();
  for (const item of dataset.packages) {
    for (const locale of item.requiredLocales) {
      const key = JSON.stringify([item.caseId, locale]);
      expected.set(key, { locale, answerType: item.question.answerType });
    }
  }
  const answered = new Set<string>();
  for (const item of response.responses) {
    const key = JSON.stringify([item.caseId, item.locale]);
    const expectedItem = expected.get(key);
    if (!expectedItem) {
      throw new Error('independentAnswerReport response case and locale are not required by the dataset');
    }
    if (expectedItem.answerType !== item.answerType) {
      throw new Error('independentAnswerReport response answerType does not match the dataset');
    }
    answered.add(key);
  }
  const coverage: QuestionGeneratorIndependentAnswerCoverageRow[] = [];
  for (const locale of dataset.requiredLocales) {
    for (const answerType of ['MULTIPLE_CHOICE', 'FREE_TEXT'] as const) {
      const applicable = [...expected.entries()].filter(([, item]) =>
        item.locale === locale && item.answerType === answerType);
      if (applicable.length === 0) continue;
      const answeredCount = applicable.filter(([key]) => answered.has(key)).length;
      coverage.push({
        locale,
        answerType,
        applicableCaseCount: applicable.length,
        answeredCaseCount: answeredCount,
        missingCaseCount: applicable.length - answeredCount,
      });
    }
  }
  const expectedResponseCount = expected.size;
  const receivedResponseCount = response.responses.length;
  return {
    reportVersion: 1,
    generatedAt: input.generatedAt,
    datasetId: dataset.datasetId,
    datasetVersion: dataset.version,
    evidenceClass: dataset.evidenceClass,
    split: dataset.split,
    datasetArtifactSha256: input.datasetArtifactSha256,
    blindPacketArtifactSha256: input.blindPacketArtifactSha256,
    responseArtifactSha256: input.responseArtifactSha256,
    reviewerRef: response.reviewerRef,
    reviewerQualificationReference: response.reviewerQualificationReference,
    submittedAt: response.submittedAt,
    expectedResponseCount,
    receivedResponseCount,
    missingResponseCount: expectedResponseCount - receivedResponseCount,
    coverage,
    note: 'Descriptive independent-answer coverage only; answers are not compared with the answer key and no correctness, content-quality, acceptance, or release decision is inferred.',
  };
}

export function getQuestionGeneratorLocaleRegistrySnapshot(): string[] {
  return [...ENABLED_LOCALES];
}
