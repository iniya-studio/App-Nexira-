import test, { after, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { Window } from 'happy-dom';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

let vite;
let dom;
let render;
let screen;
let fireEvent;
let cleanup;
let QuickBattleScreen;
let canAccessQuickBattle;

const copy = {
  home: { quickBattle: 'Quick Battle' },
  homeLabel: 'Home',
  round: 'Round',
  finalScore: 'Final score',
  correctAnswers: 'Correct answers',
  incorrect: 'Incorrect',
  timedOut: 'Timed out',
  quickBattleRegistration: {
    title: 'Create an account to compete',
    description: 'Quick Battle requires a registered account.',
    register: 'Register for free',
    dismiss: 'Back',
  },
  match: {
    serverMatch: 'SERVER MATCH',
    matchStateBackend: 'Results are verified by the server.',
    aiPreparingMatch: 'Preparing match',
    typeAnswer: 'Type your answer',
    submitAnswer: 'Submit answer',
    waitingForJudge: 'Waiting for judge',
    answerSendingSecurely: 'Sending answer',
    preparingQuestion: 'Preparing question',
    unavailable: 'Quick Battle unavailable',
    retrySynchronization: 'Retry',
    submissionNeedsRetry: 'Answer needs retry',
    retrySameAnswer: 'Retry same answer',
    authoritativeResult: 'Server-authoritative result',
    serverResult: 'Server result',
  },
};

before(async () => {
  dom = new Window({ url: 'http://localhost/' });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: dom });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: dom.document });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.navigator });
  globalThis.HTMLElement = dom.HTMLElement;
  globalThis.Node = dom.Node;
  globalThis.MutationObserver = dom.MutationObserver;
  globalThis.getComputedStyle = dom.getComputedStyle.bind(dom);
  globalThis.requestAnimationFrame = dom.requestAnimationFrame.bind(dom);
  globalThis.cancelAnimationFrame = dom.cancelAnimationFrame.bind(dom);
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  ({ render, screen, fireEvent, cleanup } = await import('@testing-library/react'));
  vite = await createServer({
    configFile: fileURLToPath(new URL('../../vite.config.js', import.meta.url)),
    server: { middlewareMode: true },
    appType: 'custom',
  });
  ({ QuickBattleScreen } = await vite.ssrLoadModule('/src/components/QuickBattleScreen.jsx'));
  ({ canAccessQuickBattle } = await vite.ssrLoadModule('/src/game/quickBattleAccess.js'));
});

afterEach(() => cleanup());

after(async () => {
  await vite?.close();
  dom?.close();
});

test('Quick Battle access is restricted to authenticated accounts', () => {
  assert.equal(canAccessQuickBattle('authenticated'), true);
  for (const status of ['guest', 'signed-out', 'offline', 'error', 'unsupported', 'loading', null]) {
    assert.equal(canAccessQuickBattle(status), false, status);
  }
});

test('guest sessions see registration guidance and cannot initialize a Quick Battle match', async () => {
  let createCalls = 0;
  let registerCalls = 0;
  const http = {
    post: async () => { createCalls += 1; throw new Error('Guest must not reach the API'); },
    get: async () => { throw new Error('Guest must not reach the API'); },
  };

  render(React.createElement(QuickBattleScreen, {
    language: 'en',
    text: copy,
    sessionReady: false,
    sessionStatus: 'guest',
    http,
    onRegister: () => { registerCalls += 1; },
    onExit: () => {},
  }));

  assert.ok(screen.getByRole('heading', { name: 'Create an account to compete' }));
  fireEvent.click(screen.getByRole('button', { name: 'Register for free' }));
  assert.equal(registerCalls, 1);
  assert.equal(createCalls, 0);
});

test('authenticated sessions initialize Quick Battle and render the server question', async () => {
  const calls = [];
  const deadlineAt = new Date(Date.now() + 60_000).toISOString();
  const http = {
    post: async (path, body) => {
      calls.push(['POST', path, body]);
      return { id: 'qb-test-1', status: 'ACTIVE', language: 'en', currentRound: 1, roundsTarget: 10 };
    },
    get: async (path) => {
      calls.push(['GET', path]);
      if (path === '/quick-battles/qb-test-1') {
        return { id: 'qb-test-1', status: 'ACTIVE', currentRound: 1, roundsTarget: 10 };
      }
      if (path === '/quick-battles/qb-test-1/current-round') {
        return {
          serverNow: new Date().toISOString(),
          currentRound: 1,
          roundsTarget: 10,
          matchStatus: 'ACTIVE',
          state: 'ACTIVE',
          round: {
            roundNumber: 1,
            state: 'ACTIVE',
            question: { prompt: 'What is 2 + 2?' },
            deadlineAt,
          },
        };
      }
      throw new Error(`Unexpected GET path: ${path}`);
    },
  };

  const result = render(React.createElement(QuickBattleScreen, {
    language: 'en',
    text: copy,
    sessionReady: true,
    sessionStatus: 'authenticated',
    http,
    onExit: () => {},
  }));

  assert.ok(await screen.findByText('What is 2 + 2?'));
  assert.equal(calls.filter(([method, path]) => method === 'POST' && path === '/quick-battles').length, 1);
  assert.ok(screen.getByPlaceholderText('Type your answer'));
  result.unmount();
});

test('a failed answer submission retries the exact same response with the same idempotency key', async () => {
  const submitted = [];
  let submitAttempts = 0;
  const deadlineAt = new Date(Date.now() + 60_000).toISOString();
  const http = {
    post: async (path, body) => {
      if (path === '/quick-battles') {
        return { id: 'qb-retry-1', status: 'ACTIVE', language: 'en', currentRound: 1, roundsTarget: 10 };
      }
      if (path === '/quick-battles/qb-retry-1/rounds/1/answers') {
        submitted.push(body);
        submitAttempts += 1;
        if (submitAttempts === 1) {
          const failure = new Error('Temporary network failure');
          failure.code = 'NETWORK_ERROR';
          throw failure;
        }
        return { accepted: true };
      }
      throw new Error(`Unexpected POST path: ${path}`);
    },
    get: async (path) => {
      if (path === '/quick-battles/qb-retry-1') {
        return { id: 'qb-retry-1', status: 'ACTIVE', currentRound: 1, roundsTarget: 10 };
      }
      if (path === '/quick-battles/qb-retry-1/current-round') {
        return {
          serverNow: new Date().toISOString(),
          currentRound: 1,
          roundsTarget: 10,
          matchStatus: 'ACTIVE',
          state: 'ACTIVE',
          round: {
            roundNumber: 1,
            state: 'ACTIVE',
            question: { prompt: 'Name the red planet.' },
            deadlineAt,
          },
        };
      }
      throw new Error(`Unexpected GET path: ${path}`);
    },
  };

  render(React.createElement(QuickBattleScreen, {
    language: 'en',
    text: copy,
    sessionReady: true,
    sessionStatus: 'authenticated',
    http,
    onExit: () => {},
  }));

  assert.ok(await screen.findByText('Name the red planet.'));
  fireEvent.change(screen.getByPlaceholderText('Type your answer'), { target: { value: '  Mars  ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Submit answer' }));
  assert.ok(await screen.findByRole('heading', { name: 'Answer needs retry' }));
  fireEvent.click(screen.getByRole('button', { name: 'Retry same answer' }));
  assert.ok(await screen.findByText('Waiting for judge'));
  assert.equal(submitted.length, 2);
  assert.deepEqual(submitted[0], submitted[1]);
  assert.equal(submitted[0].responseText, 'Mars');
  assert.equal(typeof submitted[0].idempotencyKey, 'string');
  assert.ok(submitted[0].idempotencyKey.length > 10);
});
