import test, { after, afterEach, before } from 'node:test';
import { readFile } from 'node:fs/promises';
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
let AccountSessionPanel;

before(async () => {
  vite = await createServer({
    configFile: fileURLToPath(new URL('../../vite.config.js', import.meta.url)),
    server: { middlewareMode: true },
    appType: 'custom',
  });
  ({ AccountSessionPanel } = await vite.ssrLoadModule('/src/components/AccountSessionPanel.jsx'));
});

afterEach(() => cleanup());

after(async () => {
  cleanup();
  await vite?.close();
  await browserWindow.happyDOM.abort();
});

function createLifecycle(overrides = {}) {
  return {
    loadAccountData: async () => {},
    login: async () => ({}),
    register: async () => ({ emailVerification: { delivery: 'SENT' } }),
    convertGuest: async () => ({ account: { displayName: 'Player' } }),
    createGoogleChallenge: async () => ({ nonce: 'n'.repeat(43) }),
    signInWithGoogle: async () => ({}),
    linkGoogleIdentity: async () => ({ alreadyLinked: false }),
    requestPasswordReset: async () => ({}),
    resetPassword: async () => ({}),
    changePassword: async () => ({ sessionsRevoked: 1, revokedSessions: 1 }),
    resendVerification: async () => ({ emailVerification: { delivery: 'SENT' } }),
    revokeSession: async () => ({}),
    logoutAll: async () => ({ sessionsRevoked: 2, revokedSessions: 2 }),
    logout: async () => ({}),
    ...overrides,
  };
}

function mountPanel(sessionState, options = {}) {
  const { lifecycle = createLifecycle(), ...props } = options;
  const googleAuthAdapter = props.googleAuthAdapter ?? {
    getIdentity: async (nonce) => ({ idToken: 'test-google-id-token', nonce }),
  };
  const view = render(React.createElement(AccountSessionPanel, {
    lifecycle,
    sessionState,
    language: 'en',
    googleAuthAdapter,
    ...props,
  }));
  return { lifecycle, ...view };
}

function setValue(id, value) {
  const input = document.getElementById(id);
  assert.ok(input, `Expected input #${id} to be rendered`);
  fireEvent.change(input, { target: { value } });
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

const authenticatedState = (overrides = {}) => ({
  status: 'authenticated',
  account: { email: 'player@example.com' },
  authentication: { passwordEnabled: true, providers: [] },
  emailVerification: { required: false, verified: true },
  sessions: [],
  ...overrides,
});

test('login submits trimmed credentials, blocks duplicate submission while busy, and clears the password on success', async () => {
  const pending = deferred();
  const calls = [];
  const lifecycle = createLifecycle({
    login: (credentials) => {
      calls.push(credentials);
      return pending.promise;
    },
  });
  mountPanel({ status: 'signed-out' }, { lifecycle });

  setValue('account-login-email', '  player@example.com  ');
  setValue('account-login-password', 'Correct-Horse-123');
  const submit = screen.getByRole('button', { name: /Sign in to NEXIRA/i });
  fireEvent.click(submit);

  await waitFor(() => assert.equal(submit.disabled, true));
  fireEvent.click(submit);
  assert.equal(calls.length, 1, 'a second click must not start another login request');
  assert.deepEqual(calls[0], { email: 'player@example.com', password: 'Correct-Horse-123' });

  pending.resolve({});
  await waitFor(() => assert.match(screen.getAllByRole('status').map((node) => node.textContent).join(' '), /signed in/i));
  assert.equal(document.getElementById('account-login-password').value, '');
  assert.equal(submit.disabled, false);
});

test('independent registration submits the entered profile and password through the lifecycle', async () => {
  const calls = [];
  const lifecycle = createLifecycle({
    register: async (credentials) => {
      calls.push(credentials);
      return { emailVerification: { delivery: 'SENT' } };
    },
  });
  mountPanel({ status: 'signed-out' }, { lifecycle });

  fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
  setValue('account-register-email', '  new.player@example.com ');
  setValue('account-register-username', 'new_player');
  setValue('account-register-display-name', 'New Player');
  setValue('account-register-password', 'Strong-Password-123');
  fireEvent.submit(document.getElementById('account-register-email').closest('form'));

  await waitFor(() => assert.equal(calls.length, 1));
  assert.deepEqual(calls[0], {
    email: 'new.player@example.com',
    username: 'new_player',
    displayName: 'New Player',
    password: 'Strong-Password-123',
  });
  assert.match(screen.getAllByRole('status').map((node) => node.textContent).join(' '), /verification email/i);
  assert.equal(document.getElementById('account-register-password').value, '');
});

test('guest conversion submits the guest identity fields without changing the existing conversion contract', async () => {
  const calls = [];
  const lifecycle = createLifecycle({
    convertGuest: async (credentials) => {
      calls.push(credentials);
      return { account: { displayName: 'Milad Player' } };
    },
  });
  mountPanel({ status: 'guest' }, { lifecycle });

  setValue('account-email', 'guest@example.com');
  setValue('account-username', 'guest_player');
  setValue('account-display-name', 'Milad Player');
  setValue('account-password', 'Guest-Password-123');
  fireEvent.submit(document.getElementById('account-email').closest('form'));

  await waitFor(() => assert.equal(calls.length, 1));
  assert.deepEqual(calls[0], {
    email: 'guest@example.com',
    username: 'guest_player',
    displayName: 'Milad Player',
    password: 'Guest-Password-123',
  });
  assert.equal(document.getElementById('account-email').value, '');
  assert.equal(document.getElementById('account-username').value, '');
  assert.equal(document.getElementById('account-password').value, '');
});

test('Google sign-in obtains a one-time challenge identity and submits it to the lifecycle', async () => {
  const nonce = 'g'.repeat(43);
  const identity = { idToken: 'verified-test-id-token', nonce };
  const calls = [];
  const lifecycle = createLifecycle({
    createGoogleChallenge: async () => ({ nonce }),
    signInWithGoogle: async (value) => calls.push(value),
  });
  const googleAuthAdapter = {
    getIdentity: async (receivedNonce) => {
      assert.equal(receivedNonce, nonce);
      return identity;
    },
  };
  mountPanel({ status: 'signed-out' }, { lifecycle, googleAuthAdapter });

  fireEvent.click(screen.getByRole('button', { name: /Continue with Google/i }));
  await waitFor(() => assert.equal(calls.length, 1));
  assert.deepEqual(calls[0], identity);
  assert.match(screen.getAllByRole('status').map((node) => node.textContent).join(' '), /signed in with Google/i);
});

test('Google linking is offered only after email verification and submits the verified identity', async () => {
  const nonce = 'l'.repeat(43);
  const identity = { idToken: 'verified-link-id-token', nonce };
  const calls = [];
  const lifecycle = createLifecycle({
    createGoogleChallenge: async () => ({ nonce }),
    linkGoogleIdentity: async (value) => {
      calls.push(value);
      return { alreadyLinked: false };
    },
  });
  const googleAuthAdapter = { getIdentity: async () => identity };
  mountPanel(authenticatedState(), { lifecycle, googleAuthAdapter });

  fireEvent.click(screen.getByRole('button', { name: /Link Google account/i }));
  await waitFor(() => assert.equal(calls.length, 1));
  assert.deepEqual(calls[0], identity);
  assert.match(screen.getAllByRole('status').map((node) => node.textContent).join(' '), /Google account linked/i);
});

test('verification resend calls the lifecycle and displays provider delivery status', async () => {
  const calls = [];
  const lifecycle = createLifecycle({
    resendVerification: async () => {
      calls.push(true);
      return { emailVerification: { delivery: 'SENT' } };
    },
  });
  mountPanel(authenticatedState({
    emailVerification: { required: true, verified: false, delivery: 'NOT_CONFIGURED' },
  }), { lifecycle });

  fireEvent.click(screen.getByRole('button', { name: /Resend verification email/i }));
  await waitFor(() => assert.equal(calls.length, 1));
  assert.match(screen.getAllByRole('status').map((node) => node.textContent).join(' '), /verification email sent again/i);
});

test('forgot-password submits the normalized email and keeps the response account-enumeration safe', async () => {
  const calls = [];
  const lifecycle = createLifecycle({
    requestPasswordReset: async (email) => calls.push(email),
  });
  mountPanel({ status: 'signed-out' }, { lifecycle });

  fireEvent.click(screen.getByRole('button', { name: /Forgot password/i }));
  setValue('account-forgot-email', '  player@example.com ');
  fireEvent.submit(document.getElementById('account-forgot-email').closest('form'));

  await waitFor(() => assert.deepEqual(calls, ['player@example.com']));
  assert.match(screen.getAllByRole('status').map((node) => node.textContent).join(' '), /if an eligible account exists/i);
  assert.doesNotMatch(screen.getAllByRole('status').map((node) => node.textContent).join(' '), /account exists for player@example.com/i);
});

test('password-reset deep link submits the token and invokes the consumed callback only after success', async () => {
  const token = 'r'.repeat(43);
  const calls = [];
  let consumed = 0;
  const lifecycle = createLifecycle({
    resetPassword: async (...args) => calls.push(args),
  });
  mountPanel({ status: 'signed-out' }, {
    lifecycle,
    resetToken: token,
    onResetTokenConsumed: () => { consumed += 1; },
  });

  setValue('account-reset-password', 'Replacement-Password-123');
  fireEvent.submit(document.getElementById('account-reset-password').closest('form'));

  await waitFor(() => assert.equal(calls.length, 1));
  assert.deepEqual(calls[0], [token, 'Replacement-Password-123']);
  assert.equal(consumed, 1);
  assert.ok(screen.getByRole('button', { name: /Sign in to NEXIRA/i }));
  assert.match(screen.getAllByRole('status').map((node) => node.textContent).join(' '), /previous sessions were revoked/i);
});

test('Google-only account can request password setup using its verified account email', async () => {
  const calls = [];
  const lifecycle = createLifecycle({
    requestPasswordReset: async (email) => calls.push(email),
  });
  mountPanel(authenticatedState({
    authentication: { passwordEnabled: false, providers: ['GOOGLE'] },
  }), { lifecycle });

  fireEvent.click(screen.getByRole('button', { name: /Set a password by email/i }));
  await waitFor(() => assert.deepEqual(calls, ['player@example.com']));
  assert.match(screen.getAllByRole('status').map((node) => node.textContent).join(' '), /password setup link/i);
});

test('authenticated password change submits both credentials and closes the form on success', async () => {
  const calls = [];
  const lifecycle = createLifecycle({
    changePassword: async (...args) => {
      calls.push(args);
      return { sessionsRevoked: 2, revokedSessions: 2 };
    },
  });
  mountPanel(authenticatedState(), { lifecycle });

  fireEvent.click(screen.getByRole('button', { name: /^Change password$/i }));
  setValue('account-current-password', 'Current-Password-123');
  setValue('account-new-password', 'Replacement-Password-123');
  fireEvent.submit(document.getElementById('account-current-password').closest('form'));

  await waitFor(() => assert.equal(calls.length, 1));
  assert.deepEqual(calls[0], ['Current-Password-123', 'Replacement-Password-123']);
  assert.equal(document.getElementById('account-current-password'), null);
  assert.equal(document.getElementById('account-new-password'), null);
  assert.match(screen.getAllByRole('status').map((node) => node.textContent).join(' '), /password changed/i);
});

test('selected active non-current session can be revoked from the interactive session list', async () => {
  const calls = [];
  const lifecycle = createLifecycle({
    revokeSession: async (sessionId) => calls.push(sessionId),
  });
  mountPanel(authenticatedState({
    sessions: [
      { sessionId: 'current-session', isCurrent: true, status: 'ACTIVE', createdAt: '2026-12-01T10:00:00.000Z' },
      { sessionId: 'other-session', isCurrent: false, status: 'ACTIVE', createdAt: '2026-12-02T10:00:00.000Z' },
      { sessionId: 'old-session', isCurrent: false, status: 'REVOKED', createdAt: '2026-11-01T10:00:00.000Z' },
    ],
  }), { lifecycle });

  assert.equal(screen.getAllByRole('button', { name: /Revoke session/i }).length, 1);
  fireEvent.click(screen.getByRole('button', { name: /Revoke session/i }));
  await waitFor(() => assert.deepEqual(calls, ['other-session']));
  assert.match(screen.getAllByRole('status').map((node) => node.textContent).join(' '), /selected session was revoked/i);
});

test('logout-all requires confirmation and only calls the lifecycle after approval', async () => {
  const calls = [];
  const lifecycle = createLifecycle({
    logoutAll: async () => {
      calls.push(true);
      return { sessionsRevoked: 2, revokedSessions: 2 };
    },
  });
  const originalConfirm = globalThis.confirm;
  globalThis.confirm = () => false;
  try {
    mountPanel(authenticatedState(), { lifecycle });
    fireEvent.click(screen.getByRole('button', { name: /Sign out all devices/i }));
    assert.equal(calls.length, 0);
    globalThis.confirm = () => true;
    fireEvent.click(screen.getByRole('button', { name: /Sign out all devices/i }));
    await waitFor(() => assert.equal(calls.length, 1));
    assert.match(screen.getAllByRole('status').map((node) => node.textContent).join(' '), /sessions were revoked/i);
  } finally {
    if (originalConfirm === undefined) delete globalThis.confirm;
    else globalThis.confirm = originalConfirm;
  }
});

test('current-device sign-out invokes the lifecycle and presents the signed-out result', async () => {
  const calls = [];
  const lifecycle = createLifecycle({ logout: async () => calls.push(true) });
  mountPanel(authenticatedState(), { lifecycle });

  fireEvent.click(screen.getByRole('button', { name: /^Sign out$/i }));
  await waitFor(() => assert.equal(calls.length, 1));
  assert.match(screen.getAllByRole('status').map((node) => node.textContent).join(' '), /you have signed out/i);
});

test('failed login displays a safe localized error and never exposes raw backend diagnostics', async () => {
  const lifecycle = createLifecycle({
    login: async () => {
      throw new Error('database password and internal host leaked');
    },
  });
  mountPanel({ status: 'signed-out' }, { lifecycle });

  setValue('account-login-email', 'player@example.com');
  setValue('account-login-password', 'Wrong-Password-123');
  fireEvent.click(screen.getByRole('button', { name: /Sign in to NEXIRA/i }));

  await waitFor(() => assert.ok(screen.getByRole('alert')));
  const alert = screen.getByRole('alert').textContent;
  assert.ok(alert.length > 0);
  assert.doesNotMatch(alert, /database password|internal host/i);
  assert.equal(screen.getByRole('button', { name: /Sign in to NEXIRA/i }).disabled, false);
});

test('account panel exposes an accessible region, label-associated inputs, and named actions', () => {
  mountPanel({ status: 'signed-out' });

  assert.ok(screen.getByRole('region', { name: 'Account management' }));
  assert.equal(screen.getByLabelText('Email').id, 'account-login-email');
  assert.equal(screen.getByLabelText('Password').id, 'account-login-password');
  assert.ok(screen.getByRole('group', { name: 'Sign in or create account' }));
  assert.ok(screen.getByRole('button', { name: /Continue with Google/i }));
});

test('Google linking is not rendered before the account email is verified', () => {
  mountPanel(authenticatedState({
    emailVerification: { required: true, verified: false },
  }));

  assert.equal(screen.queryByRole('button', { name: /Link Google account/i }), null);
  assert.ok(screen.getByText(/verify your NEXIRA account email before linking/i));
});


test('guest sign-in keeps the replacement warning and never routes through guest conversion', async () => {
  const loginCalls = [];
  const conversionCalls = [];
  const lifecycle = createLifecycle({
    login: async (credentials) => loginCalls.push(credentials),
    convertGuest: async (credentials) => conversionCalls.push(credentials),
  });
  mountPanel({ status: 'guest' }, { lifecycle });

  fireEvent.click(screen.getByRole('button', { name: /^Sign in$/i }));
  assert.ok(screen.getByText(/signing in replaces this device.s guest session/i));
  setValue('account-login-email', 'player@example.com');
  setValue('account-login-password', 'Existing-Password-123');
  fireEvent.submit(document.getElementById('account-login-email').closest('form'));

  await waitFor(() => assert.equal(loginCalls.length, 1));
  assert.deepEqual(loginCalls[0], { email: 'player@example.com', password: 'Existing-Password-123' });
  assert.equal(conversionCalls.length, 0);
});

test('registration exposes required fields, prevents duplicate submits while busy, and localizes failures', async () => {
  const pending = deferred();
  const calls = [];
  const lifecycle = createLifecycle({
    register: (credentials) => {
      calls.push(credentials);
      return pending.promise;
    },
  });
  mountPanel({ status: 'signed-out' }, { lifecycle });

  const modeButton = screen.getByRole('button', { name: 'Create account' });
  fireEvent.click(modeButton);
  assert.equal(modeButton.getAttribute('aria-pressed'), 'true');

  const email = document.getElementById('account-register-email');
  const username = document.getElementById('account-register-username');
  const displayName = document.getElementById('account-register-display-name');
  const password = document.getElementById('account-register-password');
  for (const field of [email, username, displayName, password]) {
    assert.equal(field.required, true);
  }
  setValue('account-register-email', 'new.player@example.com');
  setValue('account-register-username', 'new_player');
  setValue('account-register-display-name', 'New Player');
  setValue('account-register-password', 'Strong-Password-123');

  const submit = screen.getByRole('button', { name: /Create NEXIRA account/i });
  fireEvent.submit(email.closest('form'));
  await waitFor(() => assert.equal(submit.disabled, true));
  fireEvent.click(submit);
  assert.equal(calls.length, 1);

  pending.reject(new Error('SMTP password and private provider hostname'));
  await waitFor(() => assert.ok(screen.getByRole('alert')));
  assert.doesNotMatch(screen.getByRole('alert').textContent, /SMTP password|private provider hostname/i);
  assert.equal(submit.disabled, false);
});

for (const status of ['offline', 'error']) {
  test(`account creation remains visible but blocked while session status is ${status}`, async () => {
    const registerCalls = [];
    const conversionCalls = [];
    const lifecycle = createLifecycle({
      register: async (credentials) => registerCalls.push(credentials),
      convertGuest: async (credentials) => conversionCalls.push(credentials),
    });
    const panel = mountPanel({ status }, { lifecycle });

    const createAccountButton = screen.getByRole('button', { name: 'Create account' });
    fireEvent.pointerUp(createAccountButton, { pointerType: 'touch' });
    assert.equal(createAccountButton.getAttribute('aria-pressed'), 'true');
    assert.ok(document.getElementById('account-pending-email'));
    setValue('account-pending-email', 'player@example.com');
    setValue('account-pending-username', 'player_one');
    setValue('account-pending-display-name', 'Player One');
    setValue('account-pending-password', 'Strong-Password-123');

    const submit = screen.getByRole('button', { name: /Create NEXIRA account/i });
    assert.equal(submit.disabled, true);
    fireEvent.submit(document.getElementById('account-pending-email').closest('form'));
    assert.equal(registerCalls.length, 0);
    assert.equal(conversionCalls.length, 0);

    panel.rerender(React.createElement(AccountSessionPanel, {
      lifecycle,
      sessionState: { status: 'guest' },
      language: 'en',
    }));
    await waitFor(() => assert.ok(document.getElementById('account-email')));
    assert.ok(screen.getByRole('button', { name: /Create permanent account/i }));
    assert.equal(registerCalls.length, 0);
  });
}

test('Google cancellation stops before backend sign-in and presents safe feedback', async () => {
  const order = [];
  const lifecycle = createLifecycle({
    createGoogleChallenge: async () => {
      order.push('challenge');
      return { nonce: 'c'.repeat(43) };
    },
    signInWithGoogle: async () => {
      order.push('backend-sign-in');
    },
  });
  const googleAuthAdapter = {
    getIdentity: async (nonce) => {
      order.push('identity:' + nonce);
      throw new Error('Google identity acquisition was cancelled by the user');
    },
  };
  mountPanel({ status: 'signed-out' }, { lifecycle, googleAuthAdapter });

  const button = screen.getByRole('button', { name: /Continue with Google/i });
  fireEvent.click(button);
  await waitFor(() => assert.ok(screen.getByRole('alert')));

  assert.deepEqual(order, ['challenge', 'identity:' + 'c'.repeat(43)]);
  assert.equal(button.disabled, false);
  assert.doesNotMatch(screen.getByRole('alert').textContent, /cancelled by the user|Google identity acquisition/i);
});

test('verified accounts do not render the email-verification resend action', () => {
  mountPanel(authenticatedState({
    emailVerification: { required: true, verified: true, delivery: 'SENT' },
  }));

  assert.equal(screen.queryByRole('button', { name: /Resend verification email/i }), null);
});

test('failed password reset keeps the token unconsumed and hides token and backend diagnostics', async () => {
  const token = 'sensitive-reset-token-value';
  let consumed = 0;
  const lifecycle = createLifecycle({
    resetPassword: async () => {
      throw new Error('Invalid token ' + token + '; database host=db.internal');
    },
  });
  mountPanel({ status: 'signed-out' }, {
    lifecycle,
    resetToken: token,
    onResetTokenConsumed: () => { consumed += 1; },
  });

  setValue('account-reset-password', 'Replacement-Password-123');
  fireEvent.submit(document.getElementById('account-reset-password').closest('form'));
  await waitFor(() => assert.ok(screen.getByRole('alert')));

  const visibleFeedback = screen.getByRole('alert').textContent;
  assert.doesNotMatch(visibleFeedback, /sensitive-reset-token-value|db\.internal|Invalid token/i);
  assert.equal(consumed, 0);
  assert.ok(document.getElementById('account-reset-password'));
});

test('account actions are keyboard-focusable in the rendered interaction flow', () => {
  mountPanel({ status: 'signed-out' });

  const submit = screen.getByRole('button', { name: /Sign in to NEXIRA/i });
  assert.equal(submit.tabIndex, 0);
  submit.focus();
  assert.equal(document.activeElement, submit);
});


test('compact profile viewport configures touch scrolling without clipping long account content', async () => {
  const stylesheet = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  const styleElement = document.createElement('style');
  styleElement.textContent = stylesheet;
  document.head.append(styleElement);

  const viewport = document.createElement('main');
  viewport.className = 'screen info-screen';
  const profilePanel = document.createElement('section');
  profilePanel.className = 'profile-panel';
  viewport.append(profilePanel);
  document.body.append(viewport);

  const view = render(React.createElement(AccountSessionPanel, {
    lifecycle: createLifecycle(),
    sessionState: authenticatedState({
      sessions: Array.from({ length: 8 }, (_, index) => ({
        sessionId: `session-${index}`,
        status: 'ACTIVE',
        isCurrent: index === 0,
        deviceLabel: `Device ${index + 1}`,
      })),
    }),
    language: 'en',
  }), { container: profilePanel });

  const viewportStyle = getComputedStyle(viewport);
  const panelStyle = getComputedStyle(profilePanel);

  assert.equal(viewportStyle.overflowY, 'auto');
  assert.match(viewportStyle.maxHeight, /100dvh/);
  assert.equal(viewportStyle.overscrollBehaviorY, 'contain');
  assert.match(stylesheet, /-webkit-overflow-scrolling:\s*touch/);
  assert.equal(viewportStyle.touchAction, 'pan-y');
  assert.equal(panelStyle.maxHeight, 'none');
  assert.equal(panelStyle.overflow, 'visible');
  assert.equal(profilePanel.querySelectorAll('.account-session-row').length, 8);

  view.unmount();
  styleElement.remove();
  viewport.remove();
});
