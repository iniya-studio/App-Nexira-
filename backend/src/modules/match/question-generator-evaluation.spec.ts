import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type {
  QuestionGeneratorAdjudication,
  QuestionGeneratorDataset,
  QuestionGeneratorReviewAnnotation,
} from './question-generator-evaluation';
import type { GeneratedQuestion } from './question.types';
import {
  buildQuestionGeneratorBlindReviewPacket,
  buildQuestionGeneratorIndependentAnswerCoverageReport,
  validateQuestionGeneratorIndependentAnswerResponseArtifact,
  buildQuestionGeneratorReviewReport,
  captureQuestionGeneratorPackage,
  sha256Hex,
  summarizeQuestionGeneratorReviews,
  validateQuestionGeneratorDataset,
  validateQuestionGeneratorFamilySplitIsolation,
  validateQuestionGeneratorReview,
  validateQuestionGeneratorRunManifest,
} from './question-generator-evaluation';

describe('Question Generator evaluation dataset contract', () => {
  const rubric = {
    requiredConcepts: ['mars'],
    acceptEquivalentWording: true,
    notes: 'Accept concise scientifically equivalent wording.',
  };

  const basePackage = {
    caseId: 'case-001',
    questionFamilyId: 'family-mars-001',
    sourceBatchId: 'batch-local-001',
    capturedAt: '2027-01-01T10:00:00.000Z',
    evidenceClass: 'real_development_sample',
    provenance: {
      sourceEnvironment: 'staging',
      applicationCommit: 'a'.repeat(40),
      generatorVersion: 'question-generator-v4',
      provider: 'openai',
      model: 'configured-model-id',
      generationPolicyVersion: 'policy-v3',
      schemaVersion: 'question-schema-v1',
      contentVersion: 'question-content-v2',
      localeRegistryVersion: 'locale-registry-v1',
    },
    requiredLocales: ['en', 'fa'],
    question: {
      category: 'science',
      subcategoryId: 'astronomy',
      difficulty: 'medium',
      canonicalLanguage: 'en',
      answerType: 'MULTIPLE_CHOICE',
      canonicalPrompt: 'Which planet is known as the Red Planet?',
      canonicalOptions: [
        { id: 'A', text: 'Venus' },
        { id: 'B', text: 'Mars' },
      ],
      answerKey: 'B',
      gradingRubric: rubric,
      localized: {
        en: {
          prompt: 'Which planet is known as the Red Planet?',
          expectedAnswer: 'Mars',
          options: { A: 'Venus', B: 'Mars' },
          gradingRubric: rubric,
        },
        fa: {
          prompt: 'کدام سیاره به سیاره سرخ معروف است؟',
          expectedAnswer: 'مریخ',
          options: { A: 'زهره', B: 'مریخ' },
          gradingRubric: {
            requiredConcepts: ['مریخ'],
            acceptEquivalentWording: true,
            notes: 'پاسخ معادل و کوتاه پذیرفته شود.',
          },
        },
      },
      timeLimitSeconds: 30,
    },
    systemSignals: {
      structuralValidation: 'passed',
      topicVerifier: 'passed',
    },
  };

  const dataset = (): QuestionGeneratorDataset => ({
    datasetId: 'generator-dev-v1',
    version: '1.0.0',
    parentVersion: null,
    evidenceClass: 'real_development_sample',
    split: 'development',
    createdAt: '2027-01-01T10:00:00.000Z',
    requiredLocales: ['en', 'fa'],
    packages: [JSON.parse(JSON.stringify(basePackage))],
  });

  it('accepts a complete real-development package with exact locale and option alignment', () => {
    const result = validateQuestionGeneratorDataset(dataset());
    expect(result.packages).toHaveLength(1);
    expect(result.packages[0].question.localized.fa.options).toEqual({
      A: 'زهره',
      B: 'مریخ',
    });
  });

  it('exports reviewer packets without answer keys, expected answers, rubrics, or generation provenance', () => {
    const input = dataset();
    const freeTextPackage = JSON.parse(JSON.stringify(basePackage));
    freeTextPackage.caseId = 'case-002';
    freeTextPackage.questionFamilyId = 'family-free-text-002';
    freeTextPackage.sourceBatchId = 'batch-free-text-002';
    freeTextPackage.question.answerType = 'FREE_TEXT';
    freeTextPackage.question.canonicalOptions = null;
    freeTextPackage.question.answerKey = 'independently expected answer phrase';
    freeTextPackage.question.gradingRubric = {
      requiredConcepts: ['hidden concept marker'],
      acceptEquivalentWording: true,
      notes: 'hidden rubric marker',
    };
    freeTextPackage.question.localized.en.expectedAnswer = 'independently expected answer phrase';
    freeTextPackage.question.localized.en.options = {};
    freeTextPackage.question.localized.en.gradingRubric = freeTextPackage.question.gradingRubric;
    freeTextPackage.question.localized.fa.expectedAnswer = 'پاسخ مورد انتظار مستقل';
    freeTextPackage.question.localized.fa.options = {};
    freeTextPackage.question.localized.fa.gradingRubric = freeTextPackage.question.gradingRubric;
    input.packages.push(freeTextPackage);

    const packet = buildQuestionGeneratorBlindReviewPacket({
      dataset: input,
      datasetArtifactSha256: 'f'.repeat(64),
    });
    const serialized = JSON.stringify(packet);
    expect(packet.packets).toHaveLength(2);
    expect(packet.packets[0].canonicalOptions).toEqual([
      { id: 'A', text: 'Venus' }, { id: 'B', text: 'Mars' },
    ]);
    expect(packet.packets[1].canonicalOptions).toBeNull();
    expect(packet.packets[1].localized.en).toEqual({
      prompt: freeTextPackage.question.localized.en.prompt,
      options: {},
    });
    for (const forbiddenField of [
      'answerKey', 'expectedAnswer', 'gradingRubric', 'provider', 'model',
      'generatorVersion', 'generationPolicyVersion', 'systemSignals',
      'questionFamilyId', 'sourceBatchId',
    ]) expect(serialized).not.toContain(forbiddenField);
    expect(serialized).not.toContain('independently expected answer phrase');
    expect(serialized).not.toContain('hidden concept marker');
    expect(serialized).not.toContain('hidden rubric marker');
    expect(() => buildQuestionGeneratorBlindReviewPacket({
      dataset: input,
      datasetArtifactSha256: 'invalid',
    })).toThrow('lowercase SHA-256 digest');
  });

  it('validates independent answers against the blind packet before answer-key reveal', () => {
    const packet = buildQuestionGeneratorBlindReviewPacket({
      dataset: dataset(),
      datasetArtifactSha256: 'a'.repeat(64),
    });
    const response = {
      responseVersion: 1,
      datasetArtifactSha256: 'a'.repeat(64),
      blindPacketArtifactSha256: 'b'.repeat(64),
      reviewerRef: 'reviewer-independent-001',
      reviewerQualificationReference: 'qualification-record-test',
      submittedAt: '2027-01-01T12:00:00.000Z',
      responses: [
        {
          caseId: 'case-001',
          locale: 'en',
          answerType: 'MULTIPLE_CHOICE',
          selectedOptionId: 'B',
          freeTextAnswer: null,
          rationale: 'The prompt describes the planet commonly called the Red Planet.',
          evidenceReference: 'review-note-001',
        },
        {
          caseId: 'case-001',
          locale: 'fa',
          answerType: 'MULTIPLE_CHOICE',
          selectedOptionId: 'B',
          freeTextAnswer: null,
          rationale: 'متن فارسی نیز به سیاره سرخ اشاره دارد.',
          evidenceReference: null,
        },
      ],
    };
    expect(validateQuestionGeneratorIndependentAnswerResponseArtifact(response, packet, 'b'.repeat(64))).toEqual(response);
    expect(() => validateQuestionGeneratorIndependentAnswerResponseArtifact(
      response, packet, 'c'.repeat(64),
    )).toThrow('must match the exact blind packet artifact bytes');
    expect(() => validateQuestionGeneratorIndependentAnswerResponseArtifact({
      ...response,
      datasetArtifactSha256: 'c'.repeat(64),
    }, packet, 'b'.repeat(64))).toThrow('must match the blind packet dataset digest');
    expect(() => validateQuestionGeneratorIndependentAnswerResponseArtifact({
      ...response,
      responses: [...response.responses, response.responses[0]],
    }, packet, 'b'.repeat(64))).toThrow('must not duplicate a case and locale');
    expect(() => validateQuestionGeneratorIndependentAnswerResponseArtifact({
      ...response,
      responses: [{
        ...response.responses[0],
        selectedOptionId: 'Z',
      }],
    }, packet, 'b'.repeat(64))).toThrow('must identify an option shown in the blind packet');
    expect(() => validateQuestionGeneratorIndependentAnswerResponseArtifact({
      ...response,
      responses: [{
        ...response.responses[0],
        locale: 'ar',
      }],
    }, packet, 'b'.repeat(64))).toThrow('locale is not included in the blind packet case');
  });

  it('records a free-text independent answer without accepting an option identifier', () => {
    const input = dataset();
    const question = input.packages[0].question;
    question.answerType = 'FREE_TEXT';
    question.canonicalOptions = null;
    question.answerKey = 'Mars';
    question.localized.en = {
      prompt: question.canonicalPrompt,
      expectedAnswer: 'Mars',
      options: {},
      gradingRubric: rubric,
    };
    question.localized.fa = {
      prompt: 'نام سیاره سرخ چیست؟',
      expectedAnswer: 'مریخ',
      options: {},
      gradingRubric: rubric,
    };
    const packet = buildQuestionGeneratorBlindReviewPacket({
      dataset: input,
      datasetArtifactSha256: 'd'.repeat(64),
    });
    const response = {
      responseVersion: 1,
      datasetArtifactSha256: 'd'.repeat(64),
      blindPacketArtifactSha256: 'e'.repeat(64),
      reviewerRef: 'reviewer-independent-002',
      reviewerQualificationReference: 'qualification-record-test',
      submittedAt: '2027-01-01T12:30:00.000Z',
      responses: [{
        caseId: 'case-001',
        locale: 'en',
        answerType: 'FREE_TEXT',
        selectedOptionId: null,
        freeTextAnswer: 'Mars',
        rationale: 'The answer follows from the question without seeing the answer key.',
        evidenceReference: null,
      }],
    };
    expect(validateQuestionGeneratorIndependentAnswerResponseArtifact(response, packet, 'e'.repeat(64))).toEqual(response);
    expect(() => validateQuestionGeneratorIndependentAnswerResponseArtifact(
      { ...response, reviewerQualificationReference: '' }, packet, 'e'.repeat(64),
    )).toThrow('independentAnswer.reviewerQualificationReference');
    expect(() => validateQuestionGeneratorIndependentAnswerResponseArtifact({
      ...response,
      responses: [{
        ...response.responses[0],
        selectedOptionId: 'A',
      }],
    }, packet, 'e'.repeat(64))).toThrow('selectedOptionId must be null for FREE_TEXT');
  });

  it('runs the independent-answer coverage CLI against exact artifact bytes and never overwrites output', () => {
    const input = dataset();
    const directory = mkdtempSync(join(tmpdir(), 'nexira-independent-coverage-'));
    try {
      const datasetPath = join(directory, 'dataset.json');
      const packetPath = join(directory, 'blind-packet.json');
      const responsePath = join(directory, 'response.json');
      const outputPath = join(directory, 'coverage-report.json');
      const datasetBytes = Buffer.from(JSON.stringify(input, null, 2) + '\n');
      writeFileSync(datasetPath, datasetBytes);
      const datasetDigest = sha256Hex(datasetBytes);
      const packet = buildQuestionGeneratorBlindReviewPacket({
        dataset: input,
        datasetArtifactSha256: datasetDigest,
      });
      const packetBytes = Buffer.from(JSON.stringify(packet, null, 2) + '\n');
      writeFileSync(packetPath, packetBytes);
      const response = {
        responseVersion: 1,
        datasetArtifactSha256: datasetDigest,
        blindPacketArtifactSha256: sha256Hex(packetBytes),
        reviewerRef: 'reviewer-cli-smoke',
        reviewerQualificationReference: 'qualification-record-test',
        submittedAt: '2027-01-01T12:00:00.000Z',
        responses: [{
          caseId: 'case-001',
          locale: 'en',
          answerType: 'MULTIPLE_CHOICE',
          selectedOptionId: 'B',
          freeTextAnswer: null,
          rationale: 'Independent rationale.',
          evidenceReference: null,
        }],
      };
      writeFileSync(responsePath, JSON.stringify(response, null, 2) + '\n');
      const cliPath = resolve(__dirname, '../../../tools/report-question-generator-independent-coverage.ts');
      const args = ['-r', 'ts-node/register', cliPath, datasetPath, packetPath, responsePath, outputPath];
      const first = spawnSync(process.execPath, args, { encoding: 'utf8' });
      expect(first.status).toBe(0);
      const reportText = readFileSync(outputPath, 'utf8');
      const report = JSON.parse(reportText) as {
        expectedResponseCount: number;
        receivedResponseCount: number;
        missingResponseCount: number;
        responseArtifactSha256: string;
      };
      expect(report).toMatchObject({
        expectedResponseCount: 2,
        receivedResponseCount: 1,
        missingResponseCount: 1,
        responseArtifactSha256: sha256Hex(readFileSync(responsePath)),
      });
      expect(reportText).not.toContain('Independent rationale.');
      const second = spawnSync(process.execPath, args, { encoding: 'utf8' });
      expect(second.status).not.toBe(0);
      expect(readFileSync(outputPath, 'utf8')).toBe(reportText);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('bundles review and independent-answer evidence as separate, hashed tracks', () => {
    const input = dataset();
    const directory = mkdtempSync(join(tmpdir(), 'nexira-evaluation-bundle-'));
    try {
      const datasetPath = join(directory, 'dataset.json');
      const annotationsPath = join(directory, 'annotations.json');
      const adjudicationsPath = join(directory, 'adjudications.json');
      const packetPath = join(directory, 'blind-packet.json');
      const responsePath = join(directory, 'response.json');
      const outputPath = join(directory, 'evaluation-bundle.json');
      const datasetBytes = Buffer.from(JSON.stringify(input, null, 2) + '\n');
      writeFileSync(datasetPath, datasetBytes);
      writeFileSync(annotationsPath, '[]\n');
      writeFileSync(adjudicationsPath, '[]\n');
      const datasetDigest = sha256Hex(datasetBytes);
      const packet = buildQuestionGeneratorBlindReviewPacket({
        dataset: input,
        datasetArtifactSha256: datasetDigest,
      });
      const packetBytes = Buffer.from(JSON.stringify(packet, null, 2) + '\n');
      writeFileSync(packetPath, packetBytes);
      const response = {
        responseVersion: 1,
        datasetArtifactSha256: datasetDigest,
        blindPacketArtifactSha256: sha256Hex(packetBytes),
        reviewerRef: 'reviewer-bundle-smoke',
        reviewerQualificationReference: 'qualification-record-test',
        submittedAt: '2027-01-01T12:00:00.000Z',
        responses: [{
          caseId: 'case-001',
          locale: 'en',
          answerType: 'MULTIPLE_CHOICE',
          selectedOptionId: 'B',
          freeTextAnswer: null,
          rationale: 'Private independent reasoning must not enter the report.',
          evidenceReference: null,
        }],
      };
      writeFileSync(responsePath, JSON.stringify(response, null, 2) + '\n');
      const cliPath = resolve(__dirname, '../../../tools/report-question-generator-evaluation-bundle.ts');
      const args = [
        '-r', 'ts-node/register', cliPath, datasetPath, annotationsPath,
        adjudicationsPath, packetPath, responsePath, outputPath,
      ];
      const first = spawnSync(process.execPath, args, { encoding: 'utf8' });
      expect(first.status).toBe(0);
      const bundleText = readFileSync(outputPath, 'utf8');
      const bundle = JSON.parse(bundleText) as {
        bundleVersion: number;
        review: { annotationArtifactSha256: string; report: { annotationCount: number } };
        independentAnswers: {
          responseArtifactSha256: string;
          coverageReport: { expectedResponseCount: number; receivedResponseCount: number };
        };
        note: string;
      };
      expect(bundle).toMatchObject({
        bundleVersion: 1,
        review: {
          annotationArtifactSha256: sha256Hex(readFileSync(annotationsPath)),
          report: { annotationCount: 0 },
        },
        independentAnswers: {
          responseArtifactSha256: sha256Hex(readFileSync(responsePath)),
          coverageReport: { expectedResponseCount: 2, receivedResponseCount: 1 },
        },
      });
      expect(bundle.note).toContain('not converted into review annotations');
      expect(bundleText).not.toContain('Private independent reasoning');
      const second = spawnSync(process.execPath, args, { encoding: 'utf8' });
      expect(second.status).not.toBe(0);
      expect(readFileSync(outputPath, 'utf8')).toBe(bundleText);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('reports independent-answer coverage without exposing answers or inferring correctness', () => {
    const input = dataset();
    const datasetDigest = 'a'.repeat(64);
    const packetDigest = 'b'.repeat(64);
    const responseArtifact = {
      responseVersion: 1,
      datasetArtifactSha256: datasetDigest,
      blindPacketArtifactSha256: packetDigest,
      reviewerRef: 'reviewer-independent-coverage',
      reviewerQualificationReference: 'qualification-record-test',
      submittedAt: '2027-01-01T12:00:00.000Z',
      responses: [{
        caseId: 'case-001',
        locale: 'en',
        answerType: 'MULTIPLE_CHOICE',
        selectedOptionId: 'B',
        freeTextAnswer: null,
        rationale: 'The answer follows from the prompt.',
        evidenceReference: null,
      }],
    };
    const report = buildQuestionGeneratorIndependentAnswerCoverageReport({
      dataset: input,
      datasetArtifactSha256: datasetDigest,
      blindPacketArtifactSha256: packetDigest,
      responseArtifactSha256: 'c'.repeat(64),
      responseArtifact,
      generatedAt: '2027-01-01T13:00:00.000Z',
    });
    expect(report).toMatchObject({
      reviewerRef: 'reviewer-independent-coverage',
      reviewerQualificationReference: 'qualification-record-test',
      expectedResponseCount: 2,
      receivedResponseCount: 1,
      missingResponseCount: 1,
    });
    expect(report.coverage).toEqual([
      {
        locale: 'en',
        answerType: 'MULTIPLE_CHOICE',
        applicableCaseCount: 1,
        answeredCaseCount: 1,
        missingCaseCount: 0,
      },
      {
        locale: 'fa',
        answerType: 'MULTIPLE_CHOICE',
        applicableCaseCount: 1,
        answeredCaseCount: 0,
        missingCaseCount: 1,
      },
    ]);
    expect(JSON.stringify(report)).not.toContain('selectedOptionId');
    expect(JSON.stringify(report)).not.toContain('The answer follows from the prompt.');
    expect(report.note).toContain('no correctness');
    expect(() => buildQuestionGeneratorIndependentAnswerCoverageReport({
      dataset: input,
      datasetArtifactSha256: datasetDigest,
      blindPacketArtifactSha256: 'd'.repeat(64),
      responseArtifactSha256: 'c'.repeat(64),
      responseArtifact,
      generatedAt: '2027-01-01T13:00:00.000Z',
    })).toThrow('must match the exact blind packet artifact bytes');
  });

  it('captures only the allowlisted question fields and validates their provenance', () => {
    const rawQuestion = {
      ...basePackage.question,
      contentVersion: 'question-content-v2',
      generatorVersion: 'question-generator-v4',
      modelVersion: 'configured-model-id',
      generationPolicyVersion: 'policy-v3',
      participantEmail: 'must-not-be-captured@example.invalid',
    } as unknown as GeneratedQuestion;
    const captured = captureQuestionGeneratorPackage({
      caseId: 'captured-case-001',
      questionFamilyId: 'family-captured-001',
      sourceBatchId: 'batch-capture-001',
      capturedAt: '2027-01-01T11:00:00.000Z',
      evidenceClass: 'real_development_sample',
      sourceEnvironment: 'staging',
      applicationCommit: 'a'.repeat(40),
      provider: 'openai',
      schemaVersion: 'question-schema-v1',
      localeRegistryVersion: 'locale-registry-v1',
      requiredLocales: ['en', 'fa'],
      subcategoryId: 'astronomy',
      question: rawQuestion,
      systemSignals: {
        structuralValidation: 'passed',
        topicVerifier: 'passed',
      },
    });
    expect(captured.provenance.model).toBe('configured-model-id');
    expect(captured.question.localized.fa.expectedAnswer).toBe('مریخ');
    expect(captured).not.toHaveProperty('participantEmail');
    expect(captured.question).not.toHaveProperty('participantEmail');

    const unexpectedLocaleQuestion = {
      ...rawQuestion,
      localized: {
        ...(rawQuestion.localized as unknown as Record<string, unknown>),
        ar: {
          prompt: 'سؤال إضافي',
          expectedAnswer: 'إجابة',
          options: { A: 'أ', B: 'ب' },
          gradingRubric: rubric,
        },
      },
    } as unknown as GeneratedQuestion;
    expect(() => captureQuestionGeneratorPackage({
      caseId: 'captured-case-002',
      questionFamilyId: 'family-captured-002',
      sourceBatchId: 'batch-capture-001',
      capturedAt: '2027-01-01T11:00:00.000Z',
      evidenceClass: 'real_development_sample',
      sourceEnvironment: 'staging',
      applicationCommit: 'a'.repeat(40),
      provider: 'openai',
      schemaVersion: 'question-schema-v1',
      localeRegistryVersion: 'locale-registry-v1',
      requiredLocales: ['en', 'fa'],
      subcategoryId: 'astronomy',
      question: unexpectedLocaleQuestion,
      systemSignals: {
        structuralValidation: 'passed',
        topicVerifier: 'passed',
      },
    })).toThrow('must exactly match requiredLocales');
  });

  it('accepts a free-text package with aligned canonical and localized expected answers', () => {
    const input = dataset();
    const question = input.packages[0].question;
    question.answerType = 'FREE_TEXT';
    question.canonicalOptions = null;
    question.answerKey = 'Mars';
    question.localized.en = {
      prompt: question.canonicalPrompt,
      expectedAnswer: 'Mars',
      options: {},
      gradingRubric: rubric,
    };
    question.localized.fa = {
      prompt: 'نام سیاره سرخ چیست؟',
      expectedAnswer: 'مریخ',
      options: {},
      gradingRubric: {
        requiredConcepts: ['مریخ'],
        acceptEquivalentWording: true,
        notes: 'پاسخ‌های علمی هم‌معنا پذیرفته شوند.',
      },
    };
    expect(validateQuestionGeneratorDataset(input).packages[0].question.answerType).toBe('FREE_TEXT');
  });

  it('rejects an unknown or disabled locale instead of silently normalizing it', () => {
    const input = dataset();
    input.requiredLocales = ['en', 'zh-cn'];
    expect(() => validateQuestionGeneratorDataset(input)).toThrow(
      'not enabled in the backend registry',
    );
  });

  it('rejects missing localized renderings for a required locale', () => {
    const input = dataset();
    input.packages[0].question.localized = {
      en: input.packages[0].question.localized.en,
    };
    expect(() => validateQuestionGeneratorDataset(input)).toThrow(
      'must contain exactly every package-required locale',
    );
  });

  it('rejects localized option IDs that do not preserve canonical identity', () => {
    const input = dataset();
    input.packages[0].question.localized.fa.options = { A: 'زهره', C: 'مریخ' };
    expect(() => validateQuestionGeneratorDataset(input)).toThrow(
      'must preserve the canonical option IDs',
    );
  });

  it('rejects a multiple-choice answer key that is not a canonical option ID', () => {
    const input = dataset();
    input.packages[0].question.answerKey = 'Mars';
    expect(() => validateQuestionGeneratorDataset(input)).toThrow(
      'must identify exactly one canonical option ID',
    );
  });

  it('rejects canonical locale text or answer data that diverges from the canonical package', () => {
    const promptMismatch = dataset();
    promptMismatch.packages[0].question.localized.en.prompt = 'A different question';
    expect(() => validateQuestionGeneratorDataset(promptMismatch)).toThrow(
      'canonical locale prompt must match canonicalPrompt exactly',
    );

    const answerMismatch = dataset();
    answerMismatch.packages[0].question.localized.en.expectedAnswer = 'Venus';
    expect(() => validateQuestionGeneratorDataset(answerMismatch)).toThrow(
      'canonical locale expectedAnswer must match the answer-key option',
    );
  });

  it('allows each package to carry its own required locale subset while the dataset declares their union', () => {
    const input = dataset();
    input.requiredLocales = ['en', 'fa', 'ar'];
    const arabicPackage = JSON.parse(JSON.stringify(basePackage));
    arabicPackage.caseId = 'case-002';
    arabicPackage.questionFamilyId = 'family-arabic-002';
    arabicPackage.requiredLocales = ['ar'];
    arabicPackage.question.canonicalLanguage = 'ar';
    arabicPackage.question.canonicalPrompt = 'أي كوكب يُعرف بالكوكب الأحمر؟';
    arabicPackage.question.canonicalOptions = [
      { id: 'A', text: 'الزهرة' },
      { id: 'B', text: 'المريخ' },
    ];
    arabicPackage.question.gradingRubric = {
      requiredConcepts: ['المريخ'],
      acceptEquivalentWording: true,
      notes: 'تُقبل الصياغة العلمية المكافئة.',
    };
    arabicPackage.question.localized = {
      ar: {
        prompt: 'أي كوكب يُعرف بالكوكب الأحمر؟',
        expectedAnswer: 'المريخ',
        options: { A: 'الزهرة', B: 'المريخ' },
        gradingRubric: {
          requiredConcepts: ['المريخ'],
          acceptEquivalentWording: true,
          notes: 'تُقبل الصياغة العلمية المكافئة.',
        },
      },
    };
    input.packages.push(arabicPackage);
    const result = validateQuestionGeneratorDataset(input);
    expect(result.requiredLocales).toEqual(['en', 'fa', 'ar']);
    expect(result.packages[0].requiredLocales).toEqual(['en', 'fa']);
    expect(result.packages[1].requiredLocales).toEqual(['ar']);
  });

  it('rejects packages from different generator/model configurations in one dataset', () => {
    const input = dataset();
    const secondPackage = JSON.parse(JSON.stringify(basePackage));
    secondPackage.caseId = 'case-002';
    secondPackage.questionFamilyId = 'family-second-002';
    secondPackage.provenance.model = 'different-model';
    input.packages.push(secondPackage);
    expect(() => validateQuestionGeneratorDataset(input)).toThrow(
      'must not mix provenance configuration: model',
    );
  });

  it('rejects a content fingerprint that does not match the canonical question', () => {
    const input = dataset();
    input.packages[0].question.contentFingerprint = 'b'.repeat(64);
    expect(() => validateQuestionGeneratorDataset(input)).toThrow(
      'must match the normalized canonical question content',
    );
  });

  it('rejects a package whose evidence class differs from its dataset', () => {
    const input = dataset();
    input.packages[0].evidenceClass = 'synthetic_fixture';
    expect(() => validateQuestionGeneratorDataset(input)).toThrow(
      'must match its dataset evidence class',
    );
  });

  it('rejects an invalid application commit instead of recording a partial revision', () => {
    const input = dataset();
    input.packages[0].provenance.applicationCommit = 'short-sha';
    expect(() => validateQuestionGeneratorDataset(input)).toThrow(
      'full 40-character commit SHA',
    );
  });

  it('keeps question families isolated between development and locked holdout splits', () => {
    const development = dataset();
    const holdout = dataset();
    holdout.datasetId = 'generator-holdout-v1';
    holdout.evidenceClass = 'locked_release_holdout';
    holdout.split = 'locked_holdout';
    holdout.packages[0].evidenceClass = 'locked_release_holdout';

    expect(() => validateQuestionGeneratorFamilySplitIsolation([
      development,
      holdout,
    ])).toThrow('appears in multiple dataset splits');
  });

  it('accepts a genuinely independent locale review and rejects generator-derived gold labels', () => {
    const review: QuestionGeneratorReviewAnnotation = {
      caseId: 'case-001',
      reviewerRef: 'reviewer-pseudonym-01',
      reviewerRole: 'locale_reviewer', reviewerQualificationReference: 'qualification-record-test',
      reviewerQualificationReference: 'qualification-record-test',
      dimension: 'cross_locale_semantic_equivalence',
      locale: 'fa',
      rating: 'PASS',
      reviewedAt: '2027-01-01T12:00:00.000Z',
      independentOfGenerator: true,
      rationale: 'Localized question preserves the same tested fact and answer identity.',
      evidenceReference: 'review-record-001',
    };
    const knownIds = new Set(['case-001']);
    expect(validateQuestionGeneratorReview(review, knownIds)).toEqual(review);
    expect(() => validateQuestionGeneratorReview({ ...review, reviewerQualificationReference: '' }, knownIds))
      .toThrow('review.reviewerQualificationReference');
    expect(() => validateQuestionGeneratorReview({
      ...review,
      independentOfGenerator: false,
    }, knownIds)).toThrow('must be independent');
  });

  it('rejects review annotations for unknown cases and missing locale context', () => {
    const review = {
      caseId: 'unknown',
      reviewerRef: 'reviewer-01',
      reviewerRole: 'locale_reviewer', reviewerQualificationReference: 'qualification-record-test',
      reviewerQualificationReference: 'qualification-record-test',
      dimension: 'language_naturalness',
      locale: null,
      rating: 'PASS',
      reviewedAt: '2027-01-01T12:00:00.000Z',
      independentOfGenerator: true,
      rationale: 'Reviewed.',
      evidenceReference: null,
    };
    expect(() => validateQuestionGeneratorReview(review, new Set(['case-001'])))
      .toThrow('does not exist in the dataset');
    expect(() => validateQuestionGeneratorReview({
      ...review,
      caseId: 'case-001',
    }, new Set(['case-001']))).toThrow('require an enabled locale');
  });

  it('reports review coverage and rating counts without inventing acceptance thresholds', () => {
    const input = dataset();
    const reviews = [{
      caseId: 'case-001',
      reviewerRef: 'expert-01',
      reviewerRole: 'subject_matter_expert', reviewerQualificationReference: 'qualification-record-test',
      reviewerQualificationReference: 'qualification-record-test',
      dimension: 'factual_correctness',
      locale: null,
      rating: 'PASS',
      reviewedAt: '2027-01-01T12:00:00.000Z',
      independentOfGenerator: true,
      rationale: 'Fact and answer key independently verified.',
      evidenceReference: null,
    }] as QuestionGeneratorReviewAnnotation[];

    expect(summarizeQuestionGeneratorReviews(input, reviews)).toEqual({
      packageCount: 1,
      annotatedCaseCount: 1,
      unannotatedCaseCount: 0,
      annotationCount: 1,
      byDimension: {
        factual_correctness: {
          caseCount: 1,
          PASS: 1,
          MINOR_ISSUE: 0,
          MAJOR_ISSUE: 0,
          CRITICAL_FAILURE: 0,
          NOT_APPLICABLE: 0,
        },
      },
    });
  });

  it('validates a reproducible run manifest against exact dataset bytes', () => {
    const input = dataset();
    const datasetContent = JSON.stringify(input);
    const manifest = {
      manifestVersion: 1,
      runId: 'run-local-001',
      datasetId: input.datasetId,
      datasetVersion: input.version,
      evidenceClass: input.evidenceClass,
      split: input.split,
      datasetSha256: sha256Hex(datasetContent),
      applicationCommit: 'a'.repeat(40),
      generatorVersion: 'question-generator-v4',
      provider: 'openai',
      model: 'configured-model-id',
      generationPolicyVersion: 'policy-v3',
      schemaVersion: 'question-schema-v1',
      localeRegistryVersion: 'locale-registry-v1',
      evaluatorVersion: 'generator-evaluator-v1',
      startedAt: '2027-01-01T12:00:00.000Z',
      locales: ['en', 'fa'],
      sourceBatches: ['batch-local-001'],
      reviewProtocolVersion: 'NEX-GEN-EVAL-001-v0.1.0',
      reviewSummary: {
        annotationCount: 0,
        annotatedCaseCount: 0,
        unannotatedCaseCount: 1,
      },
      acceptanceCriteriaVersion: null,
      sampleSelection: {
        method: 'complete_dataset',
        windowStart: null,
        windowEnd: null,
      },
      artifacts: [{
        fileName: 'review-summary.json',
        sha256: 'e'.repeat(64),
        kind: 'metrics_report',
      }],
    };
    expect(validateQuestionGeneratorRunManifest(manifest, {
      dataset: input,
      datasetContent,
    })).toEqual(manifest);
    expect(() => validateQuestionGeneratorRunManifest({
      ...manifest,
      datasetSha256: 'd'.repeat(64),
    }, {
      dataset: input,
      datasetContent,
    })).toThrow('does not match the exact dataset artifact bytes');
    expect(() => validateQuestionGeneratorRunManifest({
      ...manifest,
      model: 'different-model',
    }, {
      dataset: input,
      datasetContent,
    })).toThrow('Run manifest provenance does not match dataset packages: model');
    expect(() => validateQuestionGeneratorRunManifest({
      ...manifest,
      sourceBatches: ['unrelated-batch'],
    }, {
      dataset: input,
      datasetContent,
    })).toThrow('must exactly match dataset source batches');
    expect(() => validateQuestionGeneratorRunManifest({
      ...manifest,
      artifacts: [{
        fileName: '../review-summary.json',
        sha256: 'e'.repeat(64),
        kind: 'metrics_report',
      }],
    }, {
      dataset: input,
      datasetContent,
    })).toThrow('must be a file name, not a path');
  });

  it('builds denominator-aware review coverage and accounts for adjudicated disagreements', () => {
    const input = dataset();
    const annotations = [
      {
        caseId: 'case-001', reviewerRef: 'expert-01', reviewerRole: 'subject_matter_expert', reviewerQualificationReference: 'qualification-record-test',
        dimension: 'factual_correctness', locale: null, rating: 'PASS',
        reviewedAt: '2027-01-01T12:00:00.000Z', independentOfGenerator: true,
        rationale: 'Independently verified.', evidenceReference: 'source-a',
      },
      {
        caseId: 'case-001', reviewerRef: 'expert-02', reviewerRole: 'subject_matter_expert', reviewerQualificationReference: 'qualification-record-test',
        dimension: 'factual_correctness', locale: null, rating: 'MAJOR_ISSUE',
        reviewedAt: '2027-01-01T12:05:00.000Z', independentOfGenerator: true,
        rationale: 'Found a factual ambiguity.', evidenceReference: 'source-b',
      },
      {
        caseId: 'case-001', reviewerRef: 'locale-01', reviewerRole: 'locale_reviewer', reviewerQualificationReference: 'qualification-record-test',
        dimension: 'language_naturalness', locale: 'fa', rating: 'PASS',
        reviewedAt: '2027-01-01T12:10:00.000Z', independentOfGenerator: true,
        rationale: 'Persian rendering is natural.', evidenceReference: null,
      },
    ] as QuestionGeneratorReviewAnnotation[];
    const adjudications: QuestionGeneratorAdjudication[] = [{
      caseId: 'case-001',
      dimension: 'factual_correctness',
      locale: null,
      reviewerRefs: ['expert-01', 'expert-02'],
      adjudicatorRef: 'adjudicator-01', adjudicatorQualificationReference: 'qualification-record-adjudicator',
      rating: 'MAJOR_ISSUE',
      decidedAt: '2027-01-01T13:00:00.000Z',
      independentOfGenerator: true,
      rationale: 'Primary source confirms a material ambiguity.',
      evidenceReference: 'adjudication-source-01',
    }];
    const report = buildQuestionGeneratorReviewReport({
      dataset: input,
      datasetArtifactSha256: sha256Hex(JSON.stringify(input)),
      annotations,
      adjudications,
      generatedAt: '2027-01-01T14:00:00.000Z',
    });
    const factual = report.coverage.find((row) =>
      row.dimension === 'factual_correctness' && row.locale === null)!;
    expect(factual).toMatchObject({
      applicableCaseCount: 1,
      reviewedCaseCount: 1,
      unreviewedCaseCount: 0,
      annotationCount: 2,
      distinctReviewerCount: 2,
      disagreementCaseCount: 1,
      adjudicatedDisagreementCaseCount: 1,
      unresolvedDisagreementCaseCount: 0,
    });
    expect(factual.ratings.PASS).toEqual({ annotationCount: 1, caseCount: 1 });
    expect(factual.ratings.MAJOR_ISSUE).toEqual({ annotationCount: 1, caseCount: 1 });

    const persian = report.coverage.find((row) =>
      row.dimension === 'language_naturalness' && row.locale === 'fa')!;
    expect(persian).toMatchObject({
      applicableCaseCount: 1, reviewedCaseCount: 1, unreviewedCaseCount: 0,
    });
    const distractors = report.coverage.find((row) =>
      row.dimension === 'multiple_choice_distractors' && row.locale === null)!;
    const freeText = report.coverage.find((row) =>
      row.dimension === 'free_text_rubric' && row.locale === null)!;
    expect(distractors.applicableCaseCount).toBe(1);
    expect(freeText.applicableCaseCount).toBe(0);
    expect(report.note).toContain('no content-quality score');
    expect(() => buildQuestionGeneratorReviewReport({
      dataset: input,
      datasetArtifactSha256: sha256Hex(JSON.stringify(input)),
      annotations,
      adjudications: [{ ...adjudications[0], adjudicatorQualificationReference: '' }],
      generatedAt: '2027-01-01T14:00:00.000Z',
    })).toThrow('adjudication.adjudicatorQualificationReference');
  });

  it('keeps unresolved reviewer disagreement visible and rejects duplicate reviewer annotations', () => {
    const input = dataset();
    const annotations = [
      {
        caseId: 'case-001', reviewerRef: 'expert-01', reviewerRole: 'subject_matter_expert', reviewerQualificationReference: 'qualification-record-test',
        dimension: 'answer_key_correctness', locale: null, rating: 'PASS',
        reviewedAt: '2027-01-01T12:00:00.000Z', independentOfGenerator: true,
        rationale: 'Verified.', evidenceReference: null,
      },
      {
        caseId: 'case-001', reviewerRef: 'expert-02', reviewerRole: 'subject_matter_expert', reviewerQualificationReference: 'qualification-record-test',
        dimension: 'answer_key_correctness', locale: null, rating: 'CRITICAL_FAILURE',
        reviewedAt: '2027-01-01T12:05:00.000Z', independentOfGenerator: true,
        rationale: 'Answer key appears incorrect.', evidenceReference: null,
      },
    ] as QuestionGeneratorReviewAnnotation[];
    const report = buildQuestionGeneratorReviewReport({
      dataset: input,
      datasetArtifactSha256: sha256Hex(JSON.stringify(input)),
      annotations,
      adjudications: [],
      generatedAt: '2027-01-01T14:00:00.000Z',
    });
    const row = report.coverage.find((item) =>
      item.dimension === 'answer_key_correctness' && item.locale === null)!;
    expect(row.disagreementCaseCount).toBe(1);
    expect(row.adjudicatedDisagreementCaseCount).toBe(0);
    expect(row.unresolvedDisagreementCaseCount).toBe(1);

    expect(() => buildQuestionGeneratorReviewReport({
      dataset: input,
      datasetArtifactSha256: sha256Hex(JSON.stringify(input)),
      annotations: [annotations[0], annotations[0]],
      adjudications: [],
      generatedAt: '2027-01-01T14:00:00.000Z',
    })).toThrow('duplicate review annotation');
  });

  it('rejects adjudication unless it resolves an actual disagreement among the exact reviewers', () => {
    const input = dataset();
    const annotations = [
      {
        caseId: 'case-001', reviewerRef: 'expert-01', reviewerRole: 'subject_matter_expert', reviewerQualificationReference: 'qualification-record-test',
        dimension: 'factual_correctness', locale: null, rating: 'PASS',
        reviewedAt: '2027-01-01T12:00:00.000Z', independentOfGenerator: true,
        rationale: 'Verified.', evidenceReference: null,
      },
      {
        caseId: 'case-001', reviewerRef: 'expert-02', reviewerRole: 'subject_matter_expert', reviewerQualificationReference: 'qualification-record-test',
        dimension: 'factual_correctness', locale: null, rating: 'MAJOR_ISSUE',
        reviewedAt: '2027-01-01T12:05:00.000Z', independentOfGenerator: true,
        rationale: 'Potential issue.', evidenceReference: null,
      },
    ] as QuestionGeneratorReviewAnnotation[];
    const adjudication: QuestionGeneratorAdjudication = {
      caseId: 'case-001', dimension: 'factual_correctness', locale: null,
      reviewerRefs: ['expert-01', 'expert-03'], adjudicatorRef: 'adjudicator-01', adjudicatorQualificationReference: 'qualification-record-adjudicator',
      rating: 'MAJOR_ISSUE', decidedAt: '2027-01-01T13:00:00.000Z',
      independentOfGenerator: true, rationale: 'Resolved.', evidenceReference: null,
    };
    expect(() => buildQuestionGeneratorReviewReport({
      dataset: input,
      datasetArtifactSha256: sha256Hex(JSON.stringify(input)),
      annotations,
      adjudications: [adjudication],
      generatedAt: '2027-01-01T14:00:00.000Z',
    })).toThrow('must exactly match the reviewers in the disagreement');
    expect(() => buildQuestionGeneratorReviewReport({
      dataset: input,
      datasetArtifactSha256: 'invalid',
      annotations,
      adjudications: [],
      generatedAt: '2027-01-01T14:00:00.000Z',
    })).toThrow('lowercase SHA-256 digest');
  });


});
