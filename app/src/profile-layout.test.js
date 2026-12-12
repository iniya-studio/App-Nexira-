import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const app = await readFile(new URL('./App.jsx', import.meta.url), 'utf8');
const styles = await readFile(new URL('./theme.css', import.meta.url), 'utf8');

test('profile keeps identity, independent battle-honors preview, and account management cards', () => {
  const profileStart = app.indexOf("{screen === 'profile' && <ScreenFrame");
  const rankingsStart = app.indexOf("{screen === 'rankings'", profileStart);
  const profileMarkup = app.slice(profileStart, rankingsStart);
  for (const className of ['profile-identity-card', 'profile-honors-preview', 'profile-account-entry']) {
    assert.ok(profileMarkup.includes(className), `missing profile card: ${className}`);
  }
  assert.equal((profileMarkup.match(/className="achievement-grid achievement-grid--preview"/g) ?? []).length, 1);
  assert.ok(profileMarkup.indexOf('profile-account-entry') > profileMarkup.indexOf('profile-honors-preview'));
});

test('the legacy three-tab card and its state are removed from the profile UI', () => {
  assert.doesNotMatch(app, /profileView|profile-tabs|profile-tab-card/);
  const profileStart = app.indexOf("{screen === 'profile' && <ScreenFrame");
  const rankingsStart = app.indexOf("{screen === 'rankings'", profileStart);
  const profileMarkup = app.slice(profileStart, rankingsStart);
  assert.doesNotMatch(profileMarkup, /profileView|profile-tabs|profile-tab-card/);
  assert.match(profileMarkup, /className="profile-card profile-account-entry"/);
  assert.match(profileMarkup, /setShowAccountModal\(true\)/);
});

test('profile keeps the non-scrolling viewport and adapts its height to the remaining cards', () => {
  assert.match(styles, /\.profile-screen\s*\{[^}]*height:\s*auto/s);
  assert.match(styles, /\.profile-screen\s*\{[^}]*overflow:\s*hidden/s);
  assert.match(styles, /\.profile-screen\s*\{[^}]*overscroll-behavior:\s*none/s);
  assert.doesNotMatch(styles, /profile-tabs|profile-tab-card/);
});
