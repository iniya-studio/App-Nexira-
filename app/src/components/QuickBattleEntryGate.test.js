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

const { cleanup, fireEvent, render, screen } = await import('@testing-library/react');
let vite;
let QuickBattleEntryGate;

before(async () => {
  vite = await createServer({
    configFile: fileURLToPath(new URL('../../vite.config.js', import.meta.url)),
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
  });
  ({ QuickBattleEntryGate } = await vite.ssrLoadModule('/src/components/QuickBattleEntryGate.jsx'));
});

afterEach(() => cleanup());
after(async () => {
  cleanup();
  await vite?.close();
  await browserWindow.happyDOM.abort();
});

const text = {
  home: { quickBattle: 'Quick Battle' },
  quickBattleRegistration: {
    title: 'Registration required',
    description: 'Create an account to enter Quick Battle.',
    register: 'Create account',
    dismiss: 'Back to Home',
  },
};

function mountEntry(sessionStatus, callbacks = {}) {
  return render(React.createElement(QuickBattleEntryGate, {
    sessionStatus,
    text,
    onEnter: callbacks.onEnter ?? (() => {}),
    onRegister: callbacks.onRegister ?? (() => {}),
    onPress: (_event, activate) => activate(),
  }));
}

test('Guest selecting the Home Quick Battle card sees registration gate and cannot enter', () => {
  const entered = [];
  const registered = [];
  mountEntry('guest', {
    onEnter: () => entered.push(true),
    onRegister: () => registered.push(true),
  });

  fireEvent.click(screen.getByRole('button', { name: 'Quick Battle' }));
  assert.ok(screen.getByRole('dialog', { name: 'Registration required' }));
  assert.equal(entered.length, 0);
  assert.equal(screen.queryByRole('heading', { name: 'Final score' }), null);
  assert.equal(screen.queryByRole('button', { name: 'Quick Battle' }).getAttribute('aria-label'), 'Quick Battle');

  fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
  assert.deepEqual(registered, [true]);
  assert.equal(entered.length, 0);
  assert.equal(screen.queryByRole('dialog'), null);
});

test('Guest can dismiss the registration gate and remain on Home', () => {
  const entered = [];
  mountEntry('guest', { onEnter: () => entered.push(true) });
  fireEvent.click(screen.getByRole('button', { name: 'Quick Battle' }));
  fireEvent.click(screen.getByRole('button', { name: 'Back to Home' }));
  assert.equal(screen.queryByRole('dialog'), null);
  assert.deepEqual(entered, []);
});

test('Registered user selecting the Home Quick Battle card enters Quick Battle directly', () => {
  const entered = [];
  const registered = [];
  mountEntry('authenticated', {
    onEnter: () => entered.push('quick-battle'),
    onRegister: () => registered.push(true),
  });

  fireEvent.click(screen.getByRole('button', { name: 'Quick Battle' }));
  assert.deepEqual(entered, ['quick-battle']);
  assert.deepEqual(registered, []);
  assert.equal(screen.queryByRole('dialog'), null);
});
