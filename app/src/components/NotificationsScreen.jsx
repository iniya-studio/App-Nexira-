import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Bell, Check, CheckCheck, Clock3, Swords, UserRound, Gift, ShieldCheck, Trash2 } from 'lucide-react';
import { getCopy } from '../i18n.js';

function copyFor(language) {
  return getCopy(language).social.notifications;
}

const FILTERS = ['ALL', 'MATCH', 'FRIENDS', 'REWARDS', 'SYSTEM'];
const CATEGORY_LABEL = { MATCH: 'matches', FRIENDS: 'friends', REWARDS: 'rewards', SYSTEM: 'system' };

function notificationCopy(item, copy) {
  const payload = item.payload && typeof item.payload === 'object' ? item.payload : {};
  if (item.type === 'MATCH_COMPLETED') {
    return {
      title: copy.matchTitle,
      body: payload.outcome === 'WIN' ? copy.matchWin : payload.outcome === 'DRAW' ? copy.matchDraw : copy.matchLoss,
    };
  }
  if (item.type === 'QUICK_BATTLE_COMPLETED') return { title: copy.matchTitle, body: copy.quickBattle };
  if (item.type === 'FRIEND_REQUEST_RECEIVED') {
    return { title: copy.friendRequest, body: payload.actorDisplayName || payload.actorUsername || copy.unknown };
  }
  if (item.type === 'FRIEND_REQUEST_ACCEPTED') {
    return { title: copy.friendAccepted, body: payload.actorDisplayName || payload.actorUsername || copy.unknown };
  }
  if (item.type === 'XP_EARNED') {
    return { title: copy.xpTitle, body: copy.xpBody.replace('{amount}', Number(payload.amount ?? 0).toLocaleString()) };
  }
  return { title: copy.systemTitle, body: copy.unknown };
}

function NotificationIcon({ category }) {
  const Icon = category === 'MATCH' ? Swords : category === 'FRIENDS' ? UserRound : category === 'REWARDS' ? Gift : ShieldCheck;
  return <span className={`social-notification-icon social-notification-icon--${String(category).toLowerCase()}`}><Icon size={19} /></span>;
}

export function NotificationsScreen({ http, language = 'en', onBack, onNavigate, onUnreadCountChange }) {
  const copy = copyFor(language);
  const [items, setItems] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [filter, setFilter] = useState('ALL');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [nextCursor, setNextCursor] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!http) {
      setLoading(false);
      setError(copy.loadError);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const response = await http.get(`/notifications?limit=50${unreadOnly ? '&unreadOnly=true' : ''}`);
      const nextItems = Array.isArray(response?.notifications) ? response.notifications : [];
      const count = Number(response?.unreadCount ?? 0);
      setItems(nextItems);
      setNextCursor(response?.nextCursor ?? null);
      setUnreadCount(count);
      onUnreadCountChange?.(count);
    } catch {
      setError(copy.loadError);
    } finally {
      setLoading(false);
    }
  }, [http, unreadOnly, copy.loadError, onUnreadCountChange]);

  const loadMore = useCallback(async () => {
    if (!http || !nextCursor || loadingMore) return;
    setLoadingMore(true);
    setError('');
    try {
      const response = await http.get(
        `/notifications?limit=50&cursor=${encodeURIComponent(nextCursor)}${unreadOnly ? '&unreadOnly=true' : ''}`,
      );
      const nextItems = Array.isArray(response?.notifications) ? response.notifications : [];
      setItems((current) => {
        const knownIds = new Set(current.map((item) => item.id));
        return [...current, ...nextItems.filter((item) => !knownIds.has(item.id))];
      });
      setNextCursor(response?.nextCursor ?? null);
      const count = Number(response?.unreadCount ?? unreadCount);
      setUnreadCount(count);
      onUnreadCountChange?.(count);
    } catch {
      setError(copy.loadError);
    } finally {
      setLoadingMore(false);
    }
  }, [http, nextCursor, loadingMore, unreadOnly, unreadCount, onUnreadCountChange, copy.loadError]);

  useEffect(() => { void load(); }, [load]);

  const visibleItems = useMemo(
    () => filter === 'ALL' ? items : items.filter((item) => item.category === filter),
    [items, filter],
  );

  const updateUnreadCount = useCallback((nextItems, nextCount) => {
    setItems(nextItems);
    setUnreadCount(nextCount);
    onUnreadCountChange?.(nextCount);
  }, [onUnreadCountChange]);

  const markRead = async (item) => {
    if (item.readAt || !http) return;
    try {
      const updated = await http.patch(`/notifications/${item.id}/read`);
      const nextItems = items.map((entry) => entry.id === item.id ? updated : entry);
      updateUnreadCount(nextItems, Math.max(0, unreadCount - 1));
    } catch {
      setError(copy.loadError);
    }
  };

  const markAllRead = async () => {
    if (!http || unreadCount === 0) return;
    try {
      await http.post('/notifications/read-all', {});
      const now = new Date().toISOString();
      updateUnreadCount(items.map((item) => item.readAt ? item : { ...item, readAt: now }), 0);
    } catch {
      setError(copy.loadError);
    }
  };

  const remove = async (item) => {
    if (!http) return;
    try {
      await http.delete(`/notifications/${item.id}`);
      const nextItems = items.filter((entry) => entry.id !== item.id);
      updateUnreadCount(nextItems, Math.max(0, unreadCount - (item.readAt ? 0 : 1)));
    } catch {
      setError(copy.loadError);
    }
  };

  const openItem = async (item) => {
    await markRead(item);
    if (item.category === 'FRIENDS') onNavigate?.('friends', item.type === 'FRIEND_REQUEST_RECEIVED' ? 'incoming' : 'friends');
    else if (item.category === 'REWARDS') onNavigate?.('profile');
  };

  return <main className="screen screen-frame social-screen notifications-screen nx-cinematic-scene" data-cinematic-scene="social">
    <header className="social-screen-header">
      <button className="social-back-button" type="button" onClick={onBack} aria-label={copy.back}><ArrowLeft size={19} /></button>
      <div><span className="social-eyebrow">{copy.eyebrow}</span><h1>{copy.title}</h1><p>{copy.subtitle}</p></div>
      <span className="social-header-icon"><Bell size={21} /></span>
    </header>

    <div className="social-toolbar">
      <div className="social-filter-row" role="group" aria-label={copy.title}>
        {FILTERS.map((value) => {
          const key = value === 'ALL' ? 'all' : CATEGORY_LABEL[value];
          return <button key={value} type="button" className={filter === value ? 'is-active' : ''} onClick={() => setFilter(value)}>{copy[key]}</button>;
        })}
      </div>
      <div className="social-notification-actions">
        <button type="button" className={unreadOnly ? 'is-active' : ''} onClick={() => setUnreadOnly((value) => !value)}>{copy.unread}{unreadCount > 0 && <b>{unreadCount}</b>}</button>
        <button type="button" onClick={markAllRead} disabled={unreadCount === 0}><CheckCheck size={15} />{copy.readAll}</button>
      </div>
    </div>

    {error && <div className="social-inline-error" role="alert">{error}<button type="button" onClick={() => void load()}>{copy.retry}</button></div>}
    {loading ? <div className="social-empty-state"><span className="social-loading-orbit" /><p>{copy.loading}</p></div>
      : visibleItems.length === 0 ? <div className="social-empty-state"><span className="social-empty-icon"><Bell size={25} /></span><h2>{copy.empty}</h2><p>{copy.emptyHint}</p></div>
        : <section className="social-notification-list" aria-live="polite">
          {visibleItems.map((item) => {
            const content = notificationCopy(item, copy);
            const date = new Date(item.createdAt);
            return <article key={item.id} className={`social-notification-card${item.readAt ? '' : ' is-unread'}`}>
              <button className="social-notification-open" type="button" onClick={() => void openItem(item)}>
                <NotificationIcon category={item.category} />
                <span className="social-notification-copy">
                  <strong>{content.title}</strong>
                  <span>{content.body}</span>
                  <small><Clock3 size={12} />{Number.isNaN(date.getTime()) ? copy.justNow : new Intl.DateTimeFormat(language || 'en', { dateStyle: 'medium', timeStyle: 'short' }).format(date)}</small>
                </span>
                {!item.readAt && <i className="social-unread-dot" aria-label={copy.unread} />}
              </button>
              <div className="social-notification-controls">
                {!item.readAt && <button type="button" onClick={() => void markRead(item)}><Check size={14} />{copy.markRead}</button>}
                <button type="button" className="social-delete-button" onClick={() => void remove(item)}><Trash2 size={14} />{copy.remove}</button>
              </div>
            </article>;
          })}
        </section>}
    {!loading && nextCursor && <div className="social-pagination-control">
      <button type="button" className="social-primary-action" onClick={() => void loadMore()} disabled={loadingMore}>
        {loadingMore ? copy.loadingMore : copy.loadMore}
      </button>
    </div>}
    <div className="social-footer-count">{unreadCount} {copy.unreadCount}</div>
  </main>;
}
