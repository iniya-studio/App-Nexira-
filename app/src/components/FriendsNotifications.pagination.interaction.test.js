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
let FriendsScreen;
let NotificationsScreen;
let HomePromotionCarousel;

before(async () => {
  vite = await createServer({
    configFile: fileURLToPath(new URL('../../vite.config.js', import.meta.url)),
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
  });
  ({ FriendsScreen } = await vite.ssrLoadModule('/src/components/FriendsScreen.jsx'));
  ({ NotificationsScreen } = await vite.ssrLoadModule('/src/components/NotificationsScreen.jsx'));
  ({ HomePromotionCarousel } = await vite.ssrLoadModule('/src/components/HomePromotionCarousel.jsx'));
});

afterEach(() => cleanup());

after(async () => {
  cleanup();
  await vite?.close();
  await browserWindow.happyDOM.abort();
});

test('FriendsScreen requests and appends the next Friends cursor page', async () => {
  const calls = [];
  const http = {
    get: async (path) => {
      calls.push(path);
      if (path === '/friends?limit=30') {
        return {
          friends: [{ id: 'friend-1', username: 'alpha', displayName: 'Alpha' }],
          nextCursor: 'friends-cursor-1',
        };
      }
      if (path === '/friends?limit=30&cursor=friends-cursor-1') {
        return {
          friends: [{ id: 'friend-2', username: 'beta', displayName: 'Beta' }],
          nextCursor: null,
        };
      }
      if (path === '/friends/requests?limit=30') {
        return { incoming: [], outgoing: [], incomingNextCursor: null, outgoingNextCursor: null };
      }
      if (path === '/friends/blocks?limit=30') return { blocked: [], nextCursor: null };
      throw new Error(`Unexpected GET ${path}`);
    },
    post: async () => ({}),
    delete: async () => ({}),
  };

  render(React.createElement(FriendsScreen, {
    http,
    language: 'en',
    sessionState: { principal: { principalType: 'USER', principalId: 'owner' } },
    onBack: () => {},
    onNavigateProfile: () => {},
  }));

  await screen.findByText('Alpha');
  const loadMore = await screen.findByRole('button', { name: 'Load more' });
  fireEvent.click(loadMore);
  await screen.findByText('Beta');

  assert.ok(calls.includes('/friends?limit=30&cursor=friends-cursor-1'));
  assert.equal(screen.getAllByRole('article').length, 2);
});

test('FriendsScreen keeps incoming, outgoing and blocked cursors independent', async () => {
  const calls = [];
  const http = {
    get: async (path) => {
      calls.push(path);
      if (path === '/friends?limit=30') return { friends: [], nextCursor: null };
      if (path === '/friends/requests?limit=30') {
        return {
          incoming: [{ id: 'incoming-1', user: { displayName: 'Incoming One', username: 'incoming_one' } }],
          outgoing: [{ id: 'outgoing-1', user: { displayName: 'Outgoing One', username: 'outgoing_one' } }],
          incomingNextCursor: 'incoming-cursor',
          outgoingNextCursor: 'outgoing-cursor',
        };
      }
      if (path === '/friends/blocks?limit=30') {
        return { blocked: [{ id: 'blocked-1', displayName: 'Blocked One', username: 'blocked_one' }], nextCursor: 'blocked-cursor' };
      }
      if (path === '/friends/requests?limit=30&direction=incoming&incomingCursor=incoming-cursor') {
        return { incoming: [{ id: 'incoming-2', user: { displayName: 'Incoming Two', username: 'incoming_two' } }], incomingNextCursor: null };
      }
      if (path === '/friends/requests?limit=30&direction=outgoing&outgoingCursor=outgoing-cursor') {
        return { outgoing: [{ id: 'outgoing-2', user: { displayName: 'Outgoing Two', username: 'outgoing_two' } }], outgoingNextCursor: null };
      }
      if (path === '/friends/blocks?limit=30&cursor=blocked-cursor') {
        return { blocked: [{ id: 'blocked-2', displayName: 'Blocked Two', username: 'blocked_two' }], nextCursor: null };
      }
      throw new Error(`Unexpected GET ${path}`);
    },
    post: async () => ({}),
    delete: async () => ({}),
  };

  render(React.createElement(FriendsScreen, {
    http,
    language: 'en',
    initialTab: 'incoming',
    sessionState: { principal: { principalType: 'USER', principalId: 'owner' } },
    onBack: () => {},
    onNavigateProfile: () => {},
  }));

  await screen.findByText('Incoming One');
  fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
  await screen.findByText('Incoming Two');
  assert.ok(calls.includes('/friends/requests?limit=30&direction=incoming&incomingCursor=incoming-cursor'));

  fireEvent.click(screen.getByRole('tab', { name: /^Sent/ }));
  await screen.findByText('Outgoing One');
  fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
  await screen.findByText('Outgoing Two');
  assert.ok(calls.includes('/friends/requests?limit=30&direction=outgoing&outgoingCursor=outgoing-cursor'));

  fireEvent.click(screen.getByRole('tab', { name: /^Blocked/ }));
  await screen.findByText('Blocked One');
  fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
  await screen.findByText('Blocked Two');
  assert.ok(calls.includes('/friends/blocks?limit=30&cursor=blocked-cursor'));
});

test('NotificationsScreen consumes nextCursor and appends without replacing the first page', async () => {
  const calls = [];
  const first = {
    id: 'notification-1',
    category: 'SYSTEM',
    type: 'SYSTEM_UPDATE',
    payload: {},
    createdAt: new Date().toISOString(),
    readAt: null,
  };
  const second = {
    id: 'notification-2',
    category: 'SYSTEM',
    type: 'SYSTEM_UPDATE',
    payload: {},
    createdAt: new Date(Date.now() - 1_000).toISOString(),
    readAt: null,
  };
  const http = {
    get: async (path) => {
      calls.push(path);
      if (path === '/notifications?limit=50') {
        return { notifications: [first], unreadCount: 2, nextCursor: 'notification-cursor-1' };
      }
      if (path === '/notifications?limit=50&cursor=notification-cursor-1') {
        return { notifications: [second], unreadCount: 2, nextCursor: null };
      }
      throw new Error(`Unexpected GET ${path}`);
    },
    patch: async () => ({}),
    post: async () => ({}),
    delete: async () => ({}),
  };

  render(React.createElement(NotificationsScreen, {
    http,
    language: 'en',
    onBack: () => {},
    onNavigate: () => {},
    onUnreadCountChange: () => {},
  }));

  await screen.findAllByText('NEXIRA update');
  const loadMore = await screen.findByRole('button', { name: 'Load more' });
  fireEvent.click(loadMore);
  await waitFor(() => assert.equal(screen.getAllByText('NEXIRA update').length, 2));

  assert.ok(calls.includes('/notifications?limit=50&cursor=notification-cursor-1'));
  assert.equal(screen.getAllByRole('article').length, 2);
  assert.equal(screen.queryByRole('button', { name: 'Load more' }), null);
});

test('FriendsScreen and NotificationsScreen render localized section labels in English and Persian', async () => {
  for (const [language, friendsLabel, notificationsLabel] of [
    ['en', 'NEXIRA / COMMUNITY', 'NEXIRA / INBOX'],
    ['fa', 'NEXIRA / جامعه', 'NEXIRA / اعلان‌ها'],
  ]) {
    render(React.createElement(FriendsScreen, {
      http: null,
      language,
      sessionState: { principal: { principalType: 'GUEST', principalId: 'guest' } },
      onBack: () => {},
      onNavigateProfile: () => {},
    }));
    assert.ok(screen.getByText(friendsLabel));
    cleanup();

    const http = {
      get: async () => ({ notifications: [], unreadCount: 0, nextCursor: null }),
      patch: async () => ({}),
      post: async () => ({}),
      delete: async () => ({}),
    };
    render(React.createElement(NotificationsScreen, {
      http,
      language,
      onBack: () => {},
      onNavigate: () => {},
      onUnreadCountChange: () => {},
    }));
    assert.ok(await screen.findByText(notificationsLabel));
    cleanup();
  }
});

test('HomePromotionCarousel exposes localized Persian controls, region name and promotion copy', () => {
  render(React.createElement(HomePromotionCarousel, { language: 'fa', reducedMotion: true }));
  assert.ok(screen.getByRole('region', { name: 'تبلیغات نکسیرا' }));
  assert.ok(screen.getByRole('button', { name: 'تبلیغ قبلی' }));
  assert.ok(screen.getByRole('button', { name: 'تبلیغ بعدی' }));
  assert.ok(screen.getByRole('group', { name: 'انتخاب تبلیغ' }));
  assert.equal(screen.getAllByRole('button', { name: /نمایش تبلیغ/ }).length, 5);
  assert.ok(screen.getByText('جهان را به چالش بکش'));
  assert.ok(screen.getByText('مهارتت را در نبردهای یک‌به‌یک ثابت کن.'));
  assert.ok(screen.getByText(/تبلیغ.*1.*از.*5/));
});
