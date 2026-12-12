import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const app = await readFile(new URL('./App.jsx', import.meta.url), 'utf8');
const styles = await readFile(new URL('./theme.css', import.meta.url), 'utf8');

test('profile replaces the top level shortcut with a home/back control', () => {
  assert.match(app, /screen === 'profile'\s*\?\s*<button className="settings-topbar-back profile-topbar-back"/);
  const profileStart = app.indexOf("{screen === 'profile' && <ScreenFrame");
  const rankingsStart = app.indexOf("{screen === 'rankings'", profileStart);
  const profileMarkup = app.slice(profileStart, rankingsStart);
  assert.doesNotMatch(profileMarkup, /className="profile-screen-actions"/);
  assert.match(profileMarkup, /className="profile-friends-action"/);
});

test('profile keeps identity, honors, tab content, and account management in independent cards', () => {
  const profileStart = app.indexOf("{screen === 'profile' && <ScreenFrame");
  const rankingsStart = app.indexOf("{screen === 'rankings'", profileStart);
  const profileMarkup = app.slice(profileStart, rankingsStart);
  for (const className of ['profile-identity-card', 'profile-honors-preview', 'profile-tab-card', 'profile-account-entry']) {
    assert.ok(profileMarkup.includes(className), `missing independent profile card: ${className}`);
  }
  assert.equal((profileMarkup.match(/className="achievement-grid achievement-grid--preview"/g) ?? []).length, 1);
  assert.match(profileMarkup, /profileView === 'progress'/);
  assert.match(profileMarkup, /profileView === 'honors'/);
  assert.match(profileMarkup, /profileView === 'stats'/);
  assert.ok(profileMarkup.indexOf('profile-account-entry') > profileMarkup.indexOf('profile-tab-card'));
});

test('profile page disables outer scrolling while allowing bounded tab content', () => {
  assert.match(styles, /\.profile-screen\s*\{[^}]*overflow:\s*hidden/s);
  assert.match(styles, /\.profile-screen\s*\{[^}]*overscroll-behavior:\s*none/s);
  assert.match(styles, /\.profile-tab-card \.profile-view:not\(\[hidden\]\)\s*\{[^}]*overflow-y:\s*auto/s);
});
