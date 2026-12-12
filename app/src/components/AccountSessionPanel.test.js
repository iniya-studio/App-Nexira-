import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

let vite;
let AccountSessionPanel;
let getLocalizedAccountError;

before(async () => {
  vite = await createServer({
    configFile: fileURLToPath(new URL('../../vite.config.js', import.meta.url)),
    server: { middlewareMode: true },
    appType: 'custom',
  });
  ({ AccountSessionPanel, getLocalizedAccountError } = await vite.ssrLoadModule('/src/components/AccountSessionPanel.jsx'));
});

after(async () => {
  await vite?.close();
});

function renderPanel(sessionState, props = {}) {
  return renderToStaticMarkup(React.createElement(AccountSessionPanel, {
    lifecycle: {},
    sessionState,
    language: 'en',
    ...props,
  }));
}

test('guest account renders the conversion form with required identity and password constraints', () => {
  const html = renderPanel({ status: 'guest' });

  assert.match(html, /id="account-session-title"/);
  assert.match(html, /Guest account active/);
  assert.match(html, /id="account-email"/);
  assert.match(html, /id="account-username"/);
  assert.match(html, /pattern="\[a-zA-Z0-9_\]\{3,20\}"/);
  assert.match(html, /id="account-display-name"/);
  assert.match(html, /id="account-password"/);
  assert.match(html, /minlength="12"/i);
  assert.match(html, /Convert your guest identity to a permanent account/);
  assert.match(html, /Continue with Google/);
});

test('signed-out account renders sign-in, registration entry, recovery and Google entry points', () => {
  const html = renderPanel({ status: 'signed-out' });

  assert.match(html, /id="account-login-email"/);
  assert.match(html, /id="account-login-password"/);
  assert.match(html, /Forgot password\?/);
  assert.match(html, /Sign in or create account/);
  assert.match(html, /Create account/);
  assert.match(html, /Continue with Google/);
});

test('offline and error states keep sign-in and recovery available without registration or guest conversion', () => {
  for (const status of ['offline', 'error']) {
    const html = renderPanel({ status });

    assert.match(html, /Account connection is unavailable/);
    assert.match(html, /id="account-login-email"/);
    assert.match(html, /id="account-login-password"/);
    assert.match(html, /Forgot password\?/);
    assert.match(html, /Continue with Google/);
    assert.match(html, /The current session could not be verified/);
    assert.doesNotMatch(html, /id="account-email"/);
    assert.doesNotMatch(html, /Create NEXIRA account/);
    assert.doesNotMatch(html, /Convert your guest identity/);
  }
});

test('password-reset deep link renders only the reset form and enforces the password minimum', () => {
  const html = renderPanel(
    { status: 'signed-out' },
    { resetToken: 'r'.repeat(43) },
  );

  assert.match(html, /id="account-reset-password"/);
  assert.match(html, /minlength="12"/i);
  assert.match(html, /Set new password/);
  assert.doesNotMatch(html, /id="account-login-email"/);
  assert.doesNotMatch(html, /Continue with Google/);
});

test('unverified registered account exposes email resend and revocation for other active sessions', () => {
  const html = renderPanel({
    status: 'authenticated',
    account: { email: 'player@example.com' },
    authentication: { passwordEnabled: true, providers: [] },
    emailVerification: { required: true, verified: false, delivery: 'NOT_CONFIGURED' },
    sessions: [
      { sessionId: 'current', isCurrent: true, status: 'ACTIVE', createdAt: '2026-01-01T00:00:00.000Z' },
      { sessionId: 'other', isCurrent: false, status: 'ACTIVE', createdAt: '2026-01-02T00:00:00.000Z' },
    ],
  });

  assert.match(html, /player@example\.com/);
  assert.match(html, /Resend verification email/);
  assert.match(html, /Verify your email to complete account security/);
  assert.match(html, /Revoke session/);
  assert.match(html, /Sign out all devices/);
  assert.doesNotMatch(html, /Sign in to NEXIRA/);
});

test('verified registered account shows verified state and hides the resend action', () => {
  const html = renderPanel({
    status: 'authenticated',
    account: { email: 'verified@example.com' },
    authentication: { passwordEnabled: true, providers: ['GOOGLE'] },
    emailVerification: { required: false, verified: true },
    sessions: [],
  });

  assert.match(html, /Account email is verified/);
  assert.match(html, /GOOGLE/);
  assert.doesNotMatch(html, /Resend verification email/);
});

test('initializing session does not expose account actions before identity is known', () => {
  const html = renderPanel({ status: 'initializing' });
  assert.equal(html, '');
});

test('Persian account view renders localized sign-in and Google actions', () => {
  const html = renderPanel({ status: 'signed-out' }, { language: 'fa' });
  assert.match(html, /مدیریت حساب/);
  assert.match(html, /ورود به نکسیرا/);
  assert.match(html, /ادامه با Google/);
});


test('account and session panel uses centralized copy in both active locales', () => {
  const english = renderPanel({ status: 'guest' }, { language: 'en' });
  const persian = renderPanel({ status: 'guest' }, { language: 'fa' });

  assert.match(english, /Account management/);
  assert.match(english, /Guest account active/);
  assert.match(english, /Create account/);
  assert.match(persian, /مدیریت حساب/);
  assert.match(persian, /حساب مهمان فعال است/);
  assert.match(persian, /ساخت حساب دائمی/);
});


test('account API errors map to safe localized messages instead of raw backend text', async () => {
  const { getCopy } = await import('../i18n.js');
  const copy = getCopy('fa').account;

  assert.equal(getLocalizedAccountError({ code: 'NETWORK_ERROR', message: 'raw backend detail' }, copy), copy.network_error);
  assert.equal(getLocalizedAccountError({ code: 'REQUEST_ABORTED' }, copy), copy.request_aborted);
  assert.equal(getLocalizedAccountError({ status: 401 }, copy), copy.authorization_failed);
  assert.equal(getLocalizedAccountError({ status: 409 }, copy), copy.conflict);
  assert.equal(getLocalizedAccountError({ status: 422 }, copy), copy.invalid_input);
  assert.equal(getLocalizedAccountError({ status: 429 }, copy), copy.rate_limited);
  assert.equal(getLocalizedAccountError({ status: 503 }, copy), copy.server_error);
  assert.equal(getLocalizedAccountError({ message: 'untrusted raw message' }, copy), copy.generic_error);
});

test('session status labels render in the selected language', () => {
  const state = {
    status: 'authenticated',
    account: { email: 'player@example.com' },
    authentication: { passwordEnabled: true, providers: [] },
    emailVerification: { required: false, verified: true },
    sessions: [{ sessionId: 'active', isCurrent: false, status: 'ACTIVE', createdAt: '2026-01-01T00:00:00.000Z' }],
  };
  const english = renderPanel(state, { language: 'en' });
  const persian = renderPanel(state, { language: 'fa' });

  assert.match(english, /Active/);
  assert.match(persian, /فعال/);
});


test('profile keeps account actions inside a dismissible modal instead of the player dossier', async () => {
  const { readFile } = await import('node:fs/promises');
  const appSource = await readFile(new URL('../App.jsx', import.meta.url), 'utf8');
  const profileStart = appSource.indexOf("{screen === 'profile' && <ScreenFrame");
  const rankingsStart = appSource.indexOf("{screen === 'rankings'", profileStart);
  assert.ok(profileStart >= 0 && rankingsStart > profileStart, 'profile screen source must be present');
  const profileSource = appSource.slice(profileStart, rankingsStart);
  const modalStart = profileSource.indexOf('className="account-modal-backdrop"');
  assert.ok(modalStart > 0, 'account modal must be part of the profile screen');
  assert.doesNotMatch(profileSource.slice(0, modalStart), /<AccountSessionPanel/, 'account forms must not occupy the profile dossier');
  assert.match(profileSource.slice(modalStart), /role="dialog" aria-modal="true"/);
  assert.match(profileSource.slice(modalStart), /onResetTokenConsumed/);
  assert.match(appSource, /if \(accountModalOpenRef\.current\) \{\s*setShowAccountModal\(false\);\s*return;/);
  assert.match(appSource, /if \(event\.key === 'Escape'\)/);
  assert.match(appSource, /createPortal\(<div/);
});

test('profile keeps the independent honors preview while the legacy progression and statistics card is absent', async () => {
  const { readFile } = await import('node:fs/promises');
  const appSource = await readFile(new URL('../App.jsx', import.meta.url), 'utf8');
  const profileStart = appSource.indexOf("{screen === 'profile' && <ScreenFrame");
  const rankingsStart = appSource.indexOf("{screen === 'rankings'", profileStart);
  const profileSource = appSource.slice(profileStart, rankingsStart);
  assert.match(profileSource, /profile-honors-preview/);
  assert.match(profileSource, /achievement-grid--preview/);
  assert.doesNotMatch(profileSource, /profile-local-record|profile-server-record|category-stat-list|profile-tab-card/);
  assert.match(appSource, /const displayLevel = serverProgress\?\.level \?\? profile\.level/);
});
