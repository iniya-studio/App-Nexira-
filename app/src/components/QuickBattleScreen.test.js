import test, { after, afterEach, before } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { Window } from 'happy-dom';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

const browserWindow = new Window({ url: 'http://localhost/' });
for (const [key, value] of Object.entries({
  window: browserWindow,
  document: browserWindow.document,
  navigator: browserWindow.navigator,
  HTMLElement: browserWindow.HTMLElement,
  Node: browserWindow.Node,
  Event: browserWindow.Event,
  MouseEvent: browserWindow.MouseEvent,
  MutationObserver: browserWindow.MutationObserver,
  getComputedStyle: browserWindow.getComputedStyle.bind(browserWindow),
  requestAnimationFrame: browserWindow.requestAnimationFrame.bind(browserWindow),
  cancelAnimationFrame: browserWindow.cancelAnimationFrame.bind(browserWindow),
})) {
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { cleanup, fireEvent, render, screen, waitFor } = await import('@testing-library/react');

let vite;
let QuickBattleScreen;

before(async () => {
  vite = await createServer({
    configFile: fileURLToPath(new URL('../../vite.config.js', import.meta.url)),
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
  });
  ({ QuickBattleScreen } = await vite.ssrLoadModule('/src/components/QuickBattleScreen.jsx'));
});

afterEach(() => cleanup());

after(async () => {
  cleanup();
  await vite?.close();
  await browserWindow.happyDOM.abort();
});

function createHttp(overrides = {}) {
  const calls = [];
  const match = { id: 'match-1', status: 'ACTIVE', currentRound: 1, roundsTarget: 10 };
  const snapshot = {
    matchId: 'match-1', matchStatus: 'ACTIVE', currentRound: 1, roundsTarget: 10,
    serverNow: new Date(Date.now()).toISOString(), state: 'ACTIVE',
    round: {
      roundNumber: 1,
      startedAt: new Date(Date.now()).toISOString(),
      deadlineAt: new Date(Date.now() + 60000).toISOString(),
      question: { prompt: 'What is 2 + 2?', answerType: 'FREE_TEXT', options: null, timeLimitSeconds: 60 },
      answer: null,
    },
  };
  const result = {
    matchId: 'match-1', totalPoints: 1200, correctAnswers: 8, incorrectAnswers: 1, noResponseCount: 1,
  };
  const http = {
    post: async (path, body) => {
      calls.push({ method: 'POST', path, body });
      if (path === '/quick-battles') return { ...match, language: body.language };
      if (path.endsWith('/answers')) return { status: 'ACCEPTED' };
      throw new Error('Unexpected POST ' + path);
    },
    get: async (path) => {
      calls.push({ method: 'GET', path });
      if (path === '/quick-battles/match-1') return { ...match };
      if (path.endsWith('/current-round')) return { ...snapshot };
      if (path.endsWith('/result')) return { ...result };
      throw new Error('Unexpected GET ' + path);
    },
  };
  return { http: { ...http, ...overrides }, calls, match, snapshot, result };
}

const text = {
  home: { quickBattle: 'Quick Battle' }, homeLabel: 'Home', round: 'Round',
  finalScore: 'Final score', correctAnswers: 'Correct', incorrect: 'Incorrect', timedOut: 'Timed out',
  quickBattleRegistration: {
    title: 'Registration required', description: 'Create an account to enter Quick Battle.',
    register: 'Create account', dismiss: 'Back to Home',
  },
  match: {
    serverMatch: 'Server match', matchStateBackend: 'Match state is controlled by the server.',
    unavailable: 'Quick Battle unavailable', retrySynchronization: 'Retry synchronization',
    aiPreparingMatch: 'Preparing match', preparingQuestion: 'Preparing question',
    waitingForJudge: 'Waiting for judge', answerSendingSecurely: 'Sending answer securely',
    typeAnswer: 'Type your answer', submitAnswer: 'Submit answer',
    submissionNeedsRetry: 'Answer needs retry', retrySameAnswer: 'Retry same answer',
    serverResult: 'Server result', authoritativeResult: 'This result was confirmed by the server.',
  },
};

function mountScreen({
  sessionStatus = 'authenticated', sessionReady = true, http,
  onExit = () => {}, onRetrySession = () => {}, onRegister = () => {}, sessionErrorCode,
} = {}) {
  return render(React.createElement(QuickBattleScreen, {
    language: 'en', text, sessionReady, sessionStatus, sessionErrorCode, http,
    onExit, onRetrySession, onRegister,
  }));
}

test('guest is blocked from Quick Battle and can only choose registration or exit', () => {
  const { http, calls } = createHttp();
  const register = [];
  const exit = [];
  mountScreen({
    sessionStatus: 'guest', http,
    onRegister: () => register.push(true), onExit: () => exit.push(true),
  });
  assert.ok(screen.getByRole('heading', { name: 'Registration required' }));
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
  fireEvent.click(screen.getByRole('button', { name: 'Back to Home' }));
  assert.deepEqual(register, [true]);
  assert.deepEqual(exit, [true]);
  assert.equal(calls.length, 0, 'guest must not create or recover a Quick Battle');
});

test('unavailable session shows the safe error code and invokes session retry', () => {
  const retry = [];
  mountScreen({
    sessionStatus: 'offline', sessionReady: false, sessionErrorCode: 'SESSION_OFFLINE',
    onRetrySession: () => retry.push(true),
  });
  assert.ok(screen.getByRole('alert').textContent.includes('SESSION_OFFLINE'));
  fireEvent.click(screen.getByRole('button', { name: 'Retry synchronization' }));
  assert.deepEqual(retry, [true]);
});

test('authenticated session starts a server match and displays the published question and countdown', async () => {
  const { http, calls } = createHttp();
  mountScreen({ http });
  await waitFor(() => assert.ok(screen.getByText('What is 2 + 2?')));
  assert.ok(screen.getByText('Round 1 / 10'));
  assert.ok(screen.getByPlaceholderText('Type your answer'));
  assert.ok(screen.getByText(/^[0-9]+s$/));
  assert.ok(calls.some((call) => call.method === 'POST' && call.path === '/quick-battles'
    && call.body.language === 'en'));
});

test('answer submission sends the entered response once and moves to waiting-for-judge', async () => {
  const { http, calls } = createHttp();
  mountScreen({ http });
  const input = await screen.findByPlaceholderText('Type your answer');
  const submit = screen.getByRole('button', { name: 'Submit answer' });
  fireEvent.change(input, { target: { value: '  four  ' } });
  await waitFor(() => assert.equal(submit.disabled, false));
  fireEvent.click(submit);
  await waitFor(() => assert.ok(screen.getByRole('status').textContent.includes('Waiting for judge')));
  const answerCalls = calls.filter((call) => call.method === 'POST' && call.path.endsWith('/answers'));
  assert.equal(answerCalls.length, 1);
  assert.equal(answerCalls[0].body.responseText, 'four');
  assert.equal(typeof answerCalls[0].body.idempotencyKey, 'string');
});

test('busy submission disables repeat interaction until the request resolves', async () => {
  let resolveAnswer;
  const answerPending = new Promise((resolve) => { resolveAnswer = resolve; });
  const { http, calls } = createHttp({
    post: async (path, body) => {
      calls.push({ method: 'POST', path, body });
      if (path === '/quick-battles') return { id: 'match-1', status: 'PREPARING', language: body.language, roundsTarget: 10, currentRound: 0 };
      if (path.endsWith('/answers')) return answerPending;
      throw new Error('Unexpected POST ' + path);
    },
  });
  mountScreen({ http });
  const input = await screen.findByPlaceholderText('Type your answer');
  fireEvent.change(input, { target: { value: 'four' } });
  const submit = screen.getByRole('button', { name: 'Submit answer' });
  await waitFor(() => assert.equal(submit.disabled, false));
  fireEvent.click(submit);
  await waitFor(() => assert.equal(submit.disabled, true));
  fireEvent.click(submit);
  assert.equal(calls.filter((call) => call.method === 'POST' && call.path.endsWith('/answers')).length, 1);
  resolveAnswer({ status: 'ACCEPTED' });
  await waitFor(() => assert.ok(screen.getByRole('status').textContent.includes('Waiting for judge')));
});

test('failed answer retry preserves the exact response and idempotency key', async () => {
  let attempts = 0;
  const answerCalls = [];
  const { http } = createHttp({
    post: async (path, body) => {
      if (path === '/quick-battles') return { id: 'match-1', status: 'PREPARING', language: body.language, roundsTarget: 10, currentRound: 0 };
      if (path.endsWith('/answers')) {
        answerCalls.push(body);
        attempts += 1;
        if (attempts === 1) throw Object.assign(new Error('private network diagnostics'), { code: 'NETWORK_ERROR' });
        return { status: 'ACCEPTED' };
      }
      throw new Error('Unexpected POST ' + path);
    },
  });
  mountScreen({ http });
  const input = await screen.findByPlaceholderText('Type your answer');
  fireEvent.change(input, { target: { value: 'four' } });
  fireEvent.click(screen.getByRole('button', { name: 'Submit answer' }));
  const retry = await screen.findByRole('button', { name: 'Retry same answer' });
  assert.ok(screen.getByRole('alert').textContent.includes('NETWORK_ERROR'));
  fireEvent.click(retry);
  await waitFor(() => assert.ok(screen.getByRole('status').textContent.includes('Waiting for judge')));
  assert.equal(answerCalls.length, 2);
  assert.deepEqual(answerCalls[1], answerCalls[0]);
});

test('shows waiting-for-judge when an accepted answer is pending adjudication', async () => {
  const { http, snapshot } = createHttp();
  snapshot.round.answer = { id: 'answer-1', status: 'PENDING_JUDGING' };
  mountScreen({ http });
  await waitFor(() => assert.ok(screen.getByRole('status').textContent.includes('Waiting for judge')));
  assert.equal(screen.queryByRole('textbox'), null);
});

test('renders only the immutable server result after completion', async () => {
  const { http, match, result } = createHttp();
  match.status = 'COMPLETED';
  mountScreen({ http });
  await waitFor(() => assert.ok(screen.getByRole('heading', { name: 'Final score' })));
  assert.equal(screen.getByText(result.totalPoints.toLocaleString()).textContent, '1,200');
  assert.ok(screen.getByText('8'));
  assert.equal(screen.getAllByText('1').length, 2);
  assert.equal(screen.queryByRole('textbox'), null);
  assert.ok(screen.getByText('This result was confirmed by the server.'));
});

test('technical void is presented without a score or player-loss result', async () => {
  const { http, match } = createHttp();
  match.status = 'VOIDED';
  mountScreen({ http });
  await waitFor(() => assert.ok(screen.getByRole('alert').textContent.includes('Quick Battle unavailable')));
  assert.equal(screen.queryByText('Final score'), null);
  assert.equal(screen.queryByText('1,200'), null);
  assert.equal(screen.getAllByRole('button', { name: 'Home' }).length, 2);
});

test('back navigation exits without creating another match', async () => {
  const { http, calls } = createHttp();
  const exits = [];
  mountScreen({ http, onExit: () => exits.push(true) });
  await screen.findByText('What is 2 + 2?');
  fireEvent.click(screen.getByRole('button', { name: 'Home' }));
  assert.deepEqual(exits, [true]);
  assert.equal(calls.filter((call) => call.method === 'POST' && call.path === '/quick-battles').length, 1);
});
