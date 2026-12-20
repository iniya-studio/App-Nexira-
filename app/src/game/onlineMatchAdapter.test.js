import test from 'node:test';
import assert from 'node:assert/strict';
import { createOnlineMatchAdapter } from './onlineMatchAdapter.js';

function makeApi(overrides = {}) {
  const calls = [];
  const api = {
    createAiMatch: async (options) => { calls.push(['createAiMatch', options]); return { id: 'match-1', status: 'WAITING', roundsTarget: 10 }; },
    getMatch: async () => ({ id: 'match-1', status: 'WAITING', currentRound: 0, roundsTarget: 10 }),
    getLiveScoreboard: async (matchId) => ({ matchId, status: 'WAITING', currentRound: 0, participants: [
      { type: 'HUMAN', status: 'ACTIVE', score: 0, isSelf: true },
      { type: 'AI', status: 'ACTIVE', score: 0, isSelf: false },
    ] }),
    getQuestionRecovery: async () => ({ status: 'PENDING', roundId: null, ready: null }),
    markRoundReady: async () => ({ startedAt: '2026-11-13T10:00:00.000Z', deadlineAt: '2026-11-13T10:00:30.000Z' }),
    getRoundQuestion: async () => ({
      matchId: 'match-1', roundId: 'round-1', roundNumber: 1, questionId: 'question-1',
      answerType: 'FREE_TEXT', prompt: 'What is the capital of France?', options: [],
      timeLimitSeconds: 30, startedAt: '2026-11-13T10:00:00.000Z', deadlineAt: '2026-11-13T10:00:30.000Z',
    }),
    submitAnswer: async (...args) => { calls.push(['submitAnswer', ...args]); return { status: 'ACCEPTED' }; },
    getRoundResult: async () => ({ status: 'ACTIVE', participants: [] }),
    getMatchResult: async () => ({ completed: false }),
    ...overrides,
  };
  return { api, calls };
}

test('starts a server-owned 1vAI match with the selected category, subcategory, and language', async () => {
  const { api, calls } = makeApi();
  const adapter = createOnlineMatchAdapter(api);
  const view = await adapter.start({ category: 'science', subcategoryId: 'physics', language: 'fa' });
  assert.equal(view.matchId, 'match-1');
  assert.equal(view.isOnline, true);
  assert.equal(view.phase, 'waiting-question');
  assert.deepEqual(calls[0], ['createAiMatch', { category: 'science', subcategoryId: 'physics', language: 'fa' }]);
});



test('rejects a 1vAI start without a category and subcategory before calling the API', async () => {
  const { api, calls } = makeApi();
  const adapter = createOnlineMatchAdapter(api);

  await assert.rejects(
    adapter.start({ category: 'science', language: 'en' }),
    /category and subcategory selection is required/,
  );
  await assert.rejects(
    adapter.start({ subcategoryId: 'physics', language: 'en' }),
    /category and subcategory selection is required/,
  );
  assert.equal(calls.some(([name]) => name === 'createAiMatch'), false);
  assert.equal(adapter.getView(), null);
});

test('sends the selected subcategory to the server and keeps it in the match snapshot', async () => {
  const { api, calls } = makeApi({
    createAiMatch: async (options) => { calls.push(['createAiMatch', options]); return { id: 'match-1', status: 'WAITING', roundsTarget: 10, category: 'science', subcategoryId: 'physics' }; },
  });
  const adapter = createOnlineMatchAdapter(api);
  const view = await adapter.start({ category: 'science', subcategoryId: 'physics', language: 'fa' });
  assert.deepEqual(calls[0], ['createAiMatch', { category: 'science', subcategoryId: 'physics', language: 'fa' }]);
  assert.equal(view.categoryId, 'science');
  assert.equal(view.subcategoryId, 'physics');
});

test('loads a generated question only after server readiness starts the shared clock', async () => {
  const startedAt = new Date(Date.now() - 1000).toISOString();
  const deadlineAt = new Date(Date.now() + 29_000).toISOString();
  const { api } = makeApi({
    getQuestionRecovery: async () => ({
      status: 'COMPLETED', roundId: 'round-1', ready: false, startedAt: null, deadlineAt: null,
    }),
    markRoundReady: async () => ({ startedAt, deadlineAt }),
    getRoundQuestion: async () => ({
      matchId: 'match-1', roundId: 'round-1', roundNumber: 1, questionId: 'question-1',
      answerType: 'FREE_TEXT', prompt: 'What is the capital of France?', options: [],
      timeLimitSeconds: 30, startedAt, deadlineAt,
    }),
  });
  const adapter = createOnlineMatchAdapter(api);
  await adapter.start({ category: 'education-mathematics', subcategoryId: 'logic-puzzles', language: 'en' });
  const view = await adapter.refresh();
  assert.equal(view.phase, 'question');
  assert.equal(view.question.answerType, 'FREE_TEXT');
  assert.equal(view.question.roundId, 'round-1');
  assert.equal(view.deadlineAt, deadlineAt);
});

test('submits free-text answers with one stable idempotency key and waits for server adjudication', async () => {
  const startedAt = new Date(Date.now() - 1000).toISOString();
  const deadlineAt = new Date(Date.now() + 29_000).toISOString();
  const { api, calls } = makeApi({
    getQuestionRecovery: async () => ({
      status: 'COMPLETED', roundId: 'round-1', ready: true,
      startedAt, deadlineAt,
    }),
    getRoundQuestion: async () => ({
      matchId: 'match-1', roundId: 'round-1', roundNumber: 1, questionId: 'question-1',
      answerType: 'FREE_TEXT', prompt: 'What is the capital of France?', options: [],
      timeLimitSeconds: 30, startedAt, deadlineAt,
    }),
  });
  const adapter = createOnlineMatchAdapter(api, { createKey: () => 'stable-answer-key-123' });
  await adapter.start({ category: 'geography', subcategoryId: 'countries', language: 'en' });
  await adapter.refresh();
  const view = await adapter.submitAnswer('Paris');
  assert.equal(view.phase, 'waiting-result');
  assert.deepEqual(calls.find(([name]) => name === 'submitAnswer'), [
    'submitAnswer', 'match-1', 'round-1', 'Paris', 'stable-answer-key-123',
  ]);
  assert.equal(view.participants[0].score, 0);
});


test('uses only scores returned by the authorized server scoreboard', async () => {
  const { api } = makeApi({
    getMatch: async () => ({ id: 'live-match', status: 'ACTIVE', currentRound: 2, roundsTarget: 10 }),
    getLiveScoreboard: async (matchId) => ({
      matchId, status: 'ACTIVE', currentRound: 2,
      participants: [
        { type: 'HUMAN', status: 'ACTIVE', score: 47, isSelf: true },
        { type: 'HUMAN', status: 'ACTIVE', score: 32, isSelf: false },
      ],
    }),
    getQuestionRecovery: async () => ({ status: 'PENDING', roundId: null, ready: null }),
  });
  const adapter = createOnlineMatchAdapter(api);
  const view = await adapter.resume('live-match', { mode: '1v1' });
  assert.deepEqual(view.participants.map((participant) => participant.score), [47, 32]);
  assert.equal(view.participants[0].isSelf, true);
  assert.equal(view.participants[1].isSelf, false);
});

test('does not reopen an already accepted answer after a cold 1v1 match recovery', async () => {
  const startedAt = new Date(Date.now() - 2_000).toISOString();
  const deadlineAt = new Date(Date.now() + 28_000).toISOString();
  let submitCalls = 0;
  const { api } = makeApi({
    getMatch: async () => ({ id: 'human-match', status: 'ACTIVE', currentRound: 1, roundsTarget: 10 }),
    getQuestionRecovery: async () => ({
      status: 'COMPLETED', roundId: 'round-1', ready: true, startedAt, deadlineAt,
    }),
    getRoundQuestion: async () => ({
      matchId: 'human-match', roundId: 'round-1', roundNumber: 1, questionId: 'question-1',
      answerType: 'FREE_TEXT', prompt: 'Question', options: [],
      timeLimitSeconds: 30, startedAt, deadlineAt, hasSubmitted: true,
    }),
    getRoundResult: async () => ({ status: 'ACTIVE', participants: [] }),
    submitAnswer: async () => { submitCalls += 1; return { status: 'ACCEPTED' }; },
  });
  const adapter = createOnlineMatchAdapter(api);
  const view = await adapter.resume('human-match', { mode: '1v1', language: 'en' });
  assert.equal(view.phase, 'waiting-result');
  assert.equal(view.question, null);
  assert.equal(view.roundId, 'round-1');
  assert.equal(submitCalls, 0);
});

test('stores only machine-readable error descriptors in the online match view', async () => {
  const { api } = makeApi({
    getMatch: async () => {
      const error = new Error('private backend diagnostic text');
      error.code = 'NETWORK_ERROR';
      error.status = 503;
      throw error;
    },
  });
  const adapter = createOnlineMatchAdapter(api);
  await assert.rejects(adapter.start({ category: 'science', subcategoryId: 'physics', language: 'en' }));
  const viewError = adapter.getView().error;
  assert.deepEqual(viewError, { code: 'NETWORK_ERROR', status: 503 });
  assert.equal(JSON.stringify(viewError).includes('private backend diagnostic text'), false);
});

test('keeps a waiting match recoverable after a transient synchronization failure', async () => {
  let shouldFail = true;
  const { api } = makeApi({
    getMatch: async () => {
      if (shouldFail) {
        shouldFail = false;
        throw new Error('temporary network failure');
      }
      return { id: 'match-1', status: 'WAITING', currentRound: 0, roundsTarget: 10 };
    },
  });
  const adapter = createOnlineMatchAdapter(api);
  await assert.rejects(adapter.start({ category: 'science', subcategoryId: 'physics', language: 'en' }), /temporary network failure/);
  assert.equal(adapter.getView().phase, 'waiting-question');
  assert.deepEqual(adapter.getView().error, { code: 'MATCH_SYNC_FAILED', status: 0 });
  const recovered = await adapter.refresh();
  assert.equal(recovered.phase, 'waiting-question');
});

test('keeps an accepted answer in waiting-result when the result read temporarily fails', async () => {
  let failFirstRead = false;
  let submitCalls = 0;
  const startedAt = new Date(Date.now() - 1000).toISOString();
  const deadlineAt = new Date(Date.now() + 29_000).toISOString();
  const { api, calls } = makeApi({
    getMatch: async () => {
      if (failFirstRead) {
        failFirstRead = false;
        throw new Error('result endpoint temporarily unavailable');
      }
      return { id: 'match-1', status: 'ACTIVE', currentRound: 1, roundsTarget: 10 };
    },
    getQuestionRecovery: async () => ({
      status: 'COMPLETED', roundId: 'round-1', ready: true, startedAt, deadlineAt,
    }),
    getRoundQuestion: async () => ({
      matchId: 'match-1', roundId: 'round-1', roundNumber: 1, questionId: 'question-1',
      answerType: 'FREE_TEXT', prompt: 'What is the capital of France?', options: [],
      timeLimitSeconds: 30, startedAt, deadlineAt,
    }),
    submitAnswer: async (...args) => {
      submitCalls += 1;
      calls.push(['submitAnswer', ...args]);
      return { status: 'ACCEPTED' };
    },
  });
  const adapter = createOnlineMatchAdapter(api, { createKey: () => 'stable-answer-key-456' });
  await adapter.start({ category: 'geography', subcategoryId: 'countries', language: 'en' });
  await adapter.refresh();
  failFirstRead = true;
  await assert.rejects(adapter.submitAnswer('Paris'), /result endpoint temporarily unavailable/);
  assert.equal(adapter.getView().phase, 'waiting-result');
  assert.equal(submitCalls, 1);
  await adapter.refresh();
  assert.equal(adapter.getView().phase, 'waiting-result');
  assert.equal(submitCalls, 1);
});

test('resumes a persisted 1v1 match and distinguishes the two human participants', async () => {
  const { api } = makeApi({
    getMatch: async () => ({ id: 'human-match', status: 'COMPLETED', currentRound: 10, roundsTarget: 10 }),
    getMatchResult: async () => ({
      completed: true,
      youWon: false,
      winnerType: 'HUMAN',
      participants: [
        { type: 'HUMAN', status: 'COMPLETED', score: 90, isSelf: true },
        { type: 'HUMAN', status: 'COMPLETED', score: 110, isSelf: false },
      ],
    }),
  });
  const adapter = createOnlineMatchAdapter(api);
  const view = await adapter.resume('human-match', { mode: '1v1', language: 'fa' });
  assert.equal(view.mode, '1v1');
  assert.equal(view.phase, 'complete');
  assert.equal(view.winnerId, 'human-2');
  assert.deepEqual(view.participants.map((participant) => participant.id), ['human-1', 'human-2']);
  assert.equal(view.participants[1].displayName, 'OPPONENT');
});

test('keeps match snapshots score-private while displaying the dedicated server scoreboard', async () => {
  const { api } = makeApi({
    getMatch: async () => ({
      id: 'active-human-match',
      status: 'ACTIVE',
      currentRound: 4,
      roundsTarget: 10,
      participants: [
        { id: 'participant-1', type: 'HUMAN', status: 'ACTIVE', isSelf: true },
        { id: 'participant-2', type: 'HUMAN', status: 'ACTIVE', isSelf: false },
      ],
    }),
    getLiveScoreboard: async (matchId) => ({
      matchId, status: 'ACTIVE', currentRound: 4,
      participants: [
        { type: 'HUMAN', status: 'ACTIVE', score: 19, isSelf: true },
        { type: 'HUMAN', status: 'ACTIVE', score: 25, isSelf: false },
      ],
    }),
    getQuestionRecovery: async () => ({ status: 'PENDING', roundId: null, ready: null }),
  });
  const snapshot = await api.getMatch('active-human-match');
  assert.equal(Object.hasOwn(snapshot.participants[0], 'score'), false);
  assert.equal(Object.hasOwn(snapshot.participants[1], 'score'), false);

  const adapter = createOnlineMatchAdapter(api);
  const view = await adapter.resume('active-human-match', { mode: '1v1', category: 'science' });
  assert.equal(view.currentRound, 4);
  assert.deepEqual(view.participants.map((participant) => participant.score), [19, 25]);
  assert.equal(view.categoryId, 'science');
});
