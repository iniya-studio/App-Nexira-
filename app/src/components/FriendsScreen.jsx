import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Search, UserPlus, Users, Check, X, UserMinus, ShieldBan, RefreshCw } from 'lucide-react';

const COPY = {
  fa: {
    title: 'دوستان', subtitle: 'بازیکن‌ها را پیدا کن و به جمع دوستانت اضافه کن.',
    friends: 'دوستان من', incoming: 'درخواست‌های دریافتی', outgoing: 'ارسالی‌ها', find: 'پیدا کردن بازیکن',
    searchPlaceholder: 'نام کاربری بازیکن…', search: 'جست‌وجو', add: 'افزودن', sent: 'درخواست ارسال شد',
    accept: 'پذیرفتن', decline: 'رد کردن', cancel: 'لغو', remove: 'حذف دوست', block: 'مسدود کردن',
    noFriends: 'هنوز دوستی اضافه نکرده‌ای.', noRequests: 'درخواستی وجود ندارد.',
    noResults: 'بازیکنی پیدا نشد.', accountRequired: 'برای استفاده از دوستان، حساب نکسیرا بساز.',
    accountAction: 'رفتن به پروفایل', loading: 'در حال بارگذاری…', error: 'عملیات انجام نشد.',
    retry: 'تلاش دوباره', back: 'بازگشت', username: 'شناسه بازیکن',
  },
  en: {
    title: 'Friends', subtitle: 'Find players and build your NEXIRA circle.',
    friends: 'My friends', incoming: 'Received', outgoing: 'Sent', find: 'Find players',
    searchPlaceholder: 'Player username…', search: 'Search', add: 'Add friend', sent: 'Request sent',
    accept: 'Accept', decline: 'Decline', cancel: 'Cancel', remove: 'Remove', block: 'Block',
    noFriends: 'Your friend list is empty.', noRequests: 'No pending requests.',
    noResults: 'No players found.', accountRequired: 'Create a NEXIRA account to use Friends.',
    accountAction: 'Open profile', loading: 'Loading…', error: 'The action could not be completed.',
    retry: 'Try again', back: 'Back', username: 'PLAYER ID',
  },
};

export function FriendsScreen({ http, language = 'en', sessionState, onBack, onNavigateProfile }) {
  const copy = COPY[language] ?? COPY.en;
  const isGuest = sessionState?.principal?.principalType === 'GUEST';
  const [tab, setTab] = useState('friends');
  const [friends, setFriends] = useState([]);
  const [incoming, setIncoming] = useState([]);
  const [outgoing, setOutgoing] = useState([]);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!http || isGuest) { setLoading(false); return; }
    setLoading(true);
    setError('');
    try {
      const [friendData, requestData] = await Promise.all([http.get('/friends'), http.get('/friends/requests')]);
      setFriends(Array.isArray(friendData?.friends) ? friendData.friends : []);
      setIncoming(Array.isArray(requestData?.incoming) ? requestData.incoming : []);
      setOutgoing(Array.isArray(requestData?.outgoing) ? requestData.outgoing : []);
    } catch { setError(copy.error); }
    finally { setLoading(false); }
  }, [http, isGuest, copy.error]);

  useEffect(() => { void load(); }, [load]);

  const searchPlayers = async () => {
    if (!http || query.trim().length < 2) return;
    setBusyId('search');
    setError('');
    try {
      const response = await http.get(`/friends/search?q=${encodeURIComponent(query.trim())}`);
      setResults(Array.isArray(response?.users) ? response.users : []);
      setSearched(true);
    } catch { setError(copy.error); }
    finally { setBusyId(''); }
  };

  const act = async (id, action, method = 'post') => {
    if (!http) return;
    setBusyId(id);
    setError('');
    try {
      if (method === 'delete') await http.delete(`/friends/${id}`);
      else await http.post(`/friends/requests/${id}/${action}`, {});
      await load();
    } catch { setError(copy.error); }
    finally { setBusyId(''); }
  };

  const sendRequest = async (username) => {
    if (!http) return;
    setBusyId(username);
    setError('');
    try {
      await http.post('/friends/requests', { username });
      setResults((current) => current.filter((user) => user.username !== username));
    } catch { setError(copy.error); }
    finally { setBusyId(''); }
  };

  const block = async (userId) => {
    if (!http) return;
    setBusyId(userId);
    try {
      await http.post(`/friends/blocks/${userId}`, {});
      await load();
      setResults((current) => current.filter((user) => user.id !== userId));
    } catch { setError(copy.error); }
    finally { setBusyId(''); }
  };

  if (isGuest) return <main className="screen screen-frame social-screen friends-screen">
    <header className="social-screen-header"><button className="social-back-button" type="button" onClick={onBack}><ArrowLeft size={19} /></button><div><span className="social-eyebrow">NEXIRA / COMMUNITY</span><h1>{copy.title}</h1></div><Users className="social-header-icon" size={23} /></header>
    <div className="social-empty-state"><span className="social-empty-icon"><Users size={26} /></span><h2>{copy.accountRequired}</h2><button type="button" className="social-primary-action" onClick={onNavigateProfile}>{copy.accountAction}</button></div>
  </main>;

  return <main className="screen screen-frame social-screen friends-screen">
    <header className="social-screen-header">
      <button className="social-back-button" type="button" onClick={onBack} aria-label={copy.back}><ArrowLeft size={19} /></button>
      <div><span className="social-eyebrow">NEXIRA / COMMUNITY</span><h1>{copy.title}</h1><p>{copy.subtitle}</p></div>
      <Users className="social-header-icon" size={23} />
    </header>

    <div className="social-filter-row social-friends-tabs" role="tablist">
      {[
        ['friends', copy.friends, friends.length],
        ['incoming', copy.incoming, incoming.length],
        ['outgoing', copy.outgoing, outgoing.length],
        ['find', copy.find, null],
      ].map(([id, label, count]) => <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'is-active' : ''} onClick={() => setTab(id)}>{label}{count > 0 && <b>{count}</b>}</button>)}
    </div>

    {error && <div className="social-inline-error" role="alert">{error}<button type="button" onClick={() => void load()}>{copy.retry}</button></div>}
    {loading ? <div className="social-empty-state"><span className="social-loading-orbit" /><p>{copy.loading}</p></div> : <>
      {tab === 'find' && <section className="social-friend-search">
        <label className="social-search-field"><Search size={18} /><input value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void searchPlayers(); }} placeholder={copy.searchPlaceholder} maxLength={32} /></label>
        <button type="button" className="social-primary-action" onClick={() => void searchPlayers()} disabled={busyId === 'search' || query.trim().length < 2}>{copy.search}</button>
        {searched && results.length === 0 && <p className="social-list-empty">{copy.noResults}</p>}
        {results.map((user) => <article className="social-person-card" key={user.id}>
          <span className="social-person-avatar"><Users size={18} /></span><span className="social-person-copy"><strong>{user.displayName}</strong><small>@{user.username}</small></span>
          <button type="button" className="social-icon-action" disabled={busyId === user.username} onClick={() => void sendRequest(user.username)} aria-label={copy.add}><UserPlus size={17} /></button>
          <button type="button" className="social-icon-action social-icon-action--danger" disabled={busyId === user.id} onClick={() => void block(user.id)} aria-label={copy.block}><ShieldBan size={16} /></button>
        </article>)}
      </section>}

      {tab === 'friends' && <section className="social-people-list">
        {friends.length === 0 ? <p className="social-list-empty">{copy.noFriends}</p> : friends.map((friend) => <article className="social-person-card" key={friend.id}>
          <span className="social-person-avatar"><Users size={18} /></span><span className="social-person-copy"><strong>{friend.displayName}</strong><small>@{friend.username}</small></span>
          <button type="button" className="social-icon-action" disabled={busyId === friend.id} onClick={() => void act(friend.id, '', 'delete')} aria-label={copy.remove}><UserMinus size={17} /></button>
          <button type="button" className="social-icon-action social-icon-action--danger" disabled={busyId === friend.id} onClick={() => void block(friend.id)} aria-label={copy.block}><ShieldBan size={16} /></button>
        </article>)}
      </section>}

      {tab === 'incoming' && <section className="social-people-list">
        {incoming.length === 0 ? <p className="social-list-empty">{copy.noRequests}</p> : incoming.map((request) => <article className="social-person-card" key={request.id}>
          <span className="social-person-avatar"><UserPlus size={18} /></span><span className="social-person-copy"><strong>{request.user.displayName}</strong><small>@{request.user.username}</small></span>
          <button type="button" className="social-icon-action social-icon-action--success" disabled={busyId === request.id} onClick={() => void act(request.id, 'accept')} aria-label={copy.accept}><Check size={17} /></button>
          <button type="button" className="social-icon-action social-icon-action--danger" disabled={busyId === request.id} onClick={() => void act(request.id, 'decline')} aria-label={copy.decline}><X size={17} /></button>
        </article>)}
      </section>}

      {tab === 'outgoing' && <section className="social-people-list">
        {outgoing.length === 0 ? <p className="social-list-empty">{copy.noRequests}</p> : outgoing.map((request) => <article className="social-person-card" key={request.id}>
          <span className="social-person-avatar"><UserPlus size={18} /></span><span className="social-person-copy"><strong>{request.user.displayName}</strong><small>@{request.user.username}</small></span>
          <button type="button" className="social-icon-action social-icon-action--danger" disabled={busyId === request.id} onClick={() => void act(request.id, 'cancel')} aria-label={copy.cancel}><X size={17} /></button>
        </article>)}
      </section>}
    </>}
    <button className="social-refresh-button" type="button" onClick={() => void load()}><RefreshCw size={14} />{copy.retry}</button>
  </main>;
}
