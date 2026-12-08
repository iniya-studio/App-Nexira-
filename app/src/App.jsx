import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Activity, ArrowLeft, ArrowRight, BarChart3, Bell, Brain, Check, Cpu, Coins, Gem,
  ChevronRight, Clock3, Flame, Globe2, Home, Languages, Medal, Play, Plus, Settings,
  RotateCcw, Scan, SlidersHorizontal, ShoppingCart, Sigma, Sparkles, Target, Timer,
  Trophy, UserRound, Users, Zap, Atom, House, Store,
} from 'lucide-react';
import {
  MODE_TIMES, completeLanguageSelection, hasCompletedLanguageSelection, loadProfile, saveProfile,
} from './game/data.js';
import { awardRun, categoryById, isValidAnswer, remainingTime, xpForNextLevel } from './game/scoring.js';
import { CATEGORY_CATALOG } from './game/categoryCatalog.js';
import { QUESTION_FIXTURES } from './game/questionFixtures.js';
import { advanceChallenge, createChallenge, isPlayableChallenge, recordAnswer } from './game/session.js';
import { createLocalMatchAdapter } from './game/localMatchAdapter.js';
import { createOfflineOneVsAiChallenge } from './game/offlineOneVsAi.js';
import { createOnlineMatchAdapter } from './game/onlineMatchAdapter.js';
import { createMatchApi } from './api/matchApi.js';
import { QuickBattleScreen } from './components/QuickBattleScreen.jsx';
import { createProgressionApi } from './api/progressionApi.js';
import { createMatchmakingApi } from './api/matchmakingApi.js';
import { createOnlineMatchmakingAdapter } from './game/onlineMatchmakingAdapter.js';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { formatCopy, getCategoryTitle, getCopy, getLocalizedApiError, getQuestionCopy } from './i18n.js';
import { getLocaleConfig, getSupportedLocales } from './locales.js';
import { loadLocaleFont } from './localeFonts.js';
import uiClickSoundUrl from './assets/nexira-premium-ui-click.mp3';
import { isUiClickTarget, playUiClick } from './uiClickAudio.js';
import { getHardwareBackDestination } from './navigation.js';
import { appSessionLifecycle } from './api/sessionLifecycle.js';
import { AccountSessionPanel } from './components/AccountSessionPanel.jsx';
import { SettingsScreen } from './components/SettingsScreen.jsx';
import { HomePromotionCarousel } from './components/HomePromotionCarousel.jsx';
import { NotificationsScreen } from './components/NotificationsScreen.jsx';
import { FriendsScreen } from './components/FriendsScreen.jsx';
import './social-screens.css';

const CATEGORY_ICONS = {
  brain: Brain,
  scan: Scan,
  sigma: Sigma,
  globe: Globe2,
  bolt: Zap,
  target: Target,
  languages: Languages,
  atom: Atom,
};
// Temporary visual-only leaderboard data. Remove by setting RANKING_DEMO_MODE to false when real ranking APIs are live.
const RANKING_DEMO_MODE = true;
const RANKING_DEMO_NAMES = [
  'رضا پهلوی', 'میلاد', 'محسن عمه خانم', 'دکتر ارنست', 'غلام پنچری',
  'جکی‌چان', 'رابرت دنیرو', 'ممد چاخان', 'رویا میرعلمی', 'یحیی گل محمدی',
];
const RANKING_DEMO_POINTS = {
  '1v1': [9840, 9510, 9210, 8870, 8420, 7990, 7540, 7210, 6890, 6510],
  '1vAI': [12040, 11750, 11320, 10770, 10210, 9650, 9210, 8780, 8320, 7900],
  'quick-battle': [7340, 7190, 7020, 6690, 6310, 5980, 5620, 5310, 4970, 4630],
};
const RANKING_DEMO_DATA = Object.fromEntries(Object.keys(RANKING_DEMO_POINTS).map((mode) => [mode, {
  eligible: true,
  entries: RANKING_DEMO_NAMES.map((displayName, index) => ({
    userId: `demo-${mode}-${index + 1}`, position: index + 1, displayName,
    username: displayName, level: 18 + ((index * 7) % 31),
    wins: 94 - index * 6, rankingPoints: RANKING_DEMO_POINTS[mode][index],
  })),
  me: { userId: 'demo-current-user', position: 2,
    displayName: 'میلاد', username: 'Milad', level: 24,
    wins: 88,
    rankingPoints: RANKING_DEMO_POINTS[mode][1] },
}]));

const STORE_TABS = ['featured', 'frames', 'profile', 'effects', 'inventory'].map((id) => ({ id }));

const STORE_ITEMS = [
  { id: 'prism-frame', group: 'frames', tone: 'prism', Icon: Sparkles },
  { id: 'ion-frame', group: 'frames', tone: 'ion', Icon: Cpu },
  { id: 'signal-plate', group: 'profile', tone: 'signal', Icon: Scan },
  { id: 'orbit-plate', group: 'profile', tone: 'orbit', Icon: Globe2 },
  { id: 'pulse-entry', group: 'effects', tone: 'pulse', Icon: Zap },
  { id: 'nova-response', group: 'effects', tone: 'nova', Icon: Target },
];


function makeRunId() {
  return globalThis.crypto?.randomUUID?.() ?? `run-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function Brand() {
  return <span className="brand" aria-label="NEXIRA">
    <img className="brand-wordmark" src="/assets/nexiratext.png" alt="NEXIRA" draggable="false" />
  </span>;
}

function ProgressBar({ profile, label }) {
  const threshold = xpForNextLevel(profile.level);
  return <div className="rank-progress-block">
    <div className="rank-progress-heading">
      <span><Sparkles size={12} /> {label} <b>{profile.level}</b></span>
      <span>{profile.xp}<i> / {threshold} XP</i></span>
    </div>
    <span className="rank-track"><span style={{ width: `${Math.min(100, profile.xp / threshold * 100)}%` }} /></span>
  </div>;
}

function ScreenHeading({ eyebrow, title, accent, description }) {
  return <div className="section-heading">
    <span className="eyebrow"><span className="live-dot" /> {eyebrow}</span>
    <h1>{title} <span>{accent}</span></h1>
    {description && <p>{description}</p>}
  </div>;
}

function ScreenFrame({ children, className = '' }) {
  return <main className={`screen screen-frame ${className} screen-enter`}>{children}</main>;
}

function GlassPanel({ children, className = '', variant = 'info', ...attributes }) {
  const panelClass = variant === 'info' ? 'info-panel glass-panel' : 'design-panel glass-panel';
  return <section {...attributes} className={`${panelClass} ${className}`}>{children}</section>;
}

function StatCard({ icon: Icon, label, value, tone = 'cyan' }) {
  return <div className={`stat-card stat-card--${tone}`}>
    <span className="stat-card-icon"><Icon size={16} /></span>
    <strong>{value}</strong><small>{label}</small>
  </div>;
}

export default function App() {
  const [profile, setProfile] = useState(() => loadProfile());
  const [isInitialLanguageSelection, setIsInitialLanguageSelection] = useState(() => !hasCompletedLanguageSelection());
  const [screen, setScreen] = useState('splash');
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0);
  const [friendsInitialTab, setFriendsInitialTab] = useState('friends');
  const [fontReady, setFontReady] = useState(false);
  const [languageChanging, setLanguageChanging] = useState(false);
  const [languagePickerOpen, setLanguagePickerOpen] = useState(false);
  const [passwordResetToken, setPasswordResetToken] = useState(null);
  const [entryMatchMode, setEntryMatchMode] = useState(null);
  const [profileView, setProfileView] = useState('progress');
  const [resultsView, setResultsView] = useState('summary');
  const screenRef = useRef(screen);
  const settingsSystemBackRef = useRef(null);
  const uiClickAudioRef = useRef(null);
  const registerSettingsSystemBack = useCallback((handler) => {
    settingsSystemBackRef.current = handler;
  }, []);
  const [run, setRun] = useState(null);
  const [matchView, setMatchView] = useState(null);
  const [matchmakingView, setMatchmakingView] = useState(null);
  const [matchmakingRecoveryRetry, setMatchmakingRecoveryRetry] = useState(0);
  const [matchRemaining, setMatchRemaining] = useState(10);
  const [matchError, setMatchError] = useState('');
  const [matchBusy, setMatchBusy] = useState(false);
  const [onlineAnswerText, setOnlineAnswerText] = useState('');
  const [remaining, setRemaining] = useState(10);
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const [isPageVisible, setIsPageVisible] = useState(() => !document.hidden);
  const [storageFailed, setStorageFailed] = useState(false);
  const [sessionState, setSessionState] = useState(() => appSessionLifecycle.getState());
  const sessionIdentityKey = sessionState.principal
    ? `${sessionState.principal.principalType}:${sessionState.principal.principalId}`
    : 'none';
  const socialHttp = ['guest', 'authenticated'].includes(sessionState.status)
    ? appSessionLifecycle.getHttpClient()
    : null;
  const sessionIdentityRef = useRef(sessionIdentityKey);
  const [serverProgress, setServerProgress] = useState(null);
  const [rankingByMode, setRankingByMode] = useState({});
  const [rankingMode, setRankingMode] = useState('1v1');
  const [rankingLoadingByMode, setRankingLoadingByMode] = useState({});
  const [rankingErrorsByMode, setRankingErrorsByMode] = useState({});
  const [storeTab, setStoreTab] = useState('featured');
  const [storePreviewId, setStorePreviewId] = useState(null);
  const [progressionLoading, setProgressionLoading] = useState(false);
  const [progressionError, setProgressionError] = useState('');
  const [splashExiting, setSplashExiting] = useState(false);
  const [splashImageReady, setSplashImageReady] = useState(false);
  const profileRef = useRef(profile);
  const runRef = useRef(run);
  const timerStartedAt = useRef(Date.now());
  const timerRemainingRef = useRef(10);
  const timerQuestionIndexRef = useRef(null);
  const matchAdapterRef = useRef(null);
  const onlineMatchAdapterRef = useRef(null);
  const onlineMatchmakingAdapterRef = useRef(null);
  const matchmakingTransitionRef = useRef(null);
  const matchmakingRecoveryPrincipalRef = useRef(null);
  const matchmakingRecoveryAttemptRef = useRef(0);
  const cancelMatchmakingRef = useRef(null);
  const matchTimerRemainingRef = useRef(10);
  const matchTimerKeyRef = useRef(null);
  const progressionRequestRef = useRef(0);
  const rankingRequestRef = useRef({});
  const languageChangeRequestRef = useRef(0);
  if (!matchAdapterRef.current) matchAdapterRef.current = createLocalMatchAdapter();

  const language = profile.settings.language;
  const text = getCopy(language);
  const localeConfig = getLocaleConfig(language);
  const playerName = profile.playerName === 'OPERATOR' ? text.operatorDefault : profile.playerName;
  const prefersReducedMotion = profile.settings.reducedMotion;
  const publicOneVsOneEnabled = import.meta.env.VITE_ENABLE_PUBLIC_1V1 === 'true';
  const displayLevel = serverProgress?.level ?? profile.level;
  const displayXp = serverProgress?.currentLevelXp ?? profile.xp;
  const displayTotalXp = serverProgress?.totalXp ?? String(profile.totalXp);
  const localThreshold = xpForNextLevel(profile.level);
  const threshold = serverProgress?.xpRequiredForNextLevel ?? localThreshold;
  const displayProgressPercent = serverProgress?.progressPercent ?? Math.min(100, Math.floor((profile.xp / threshold) * 100));
  const liveRanking = rankingByMode[rankingMode] ?? null;
  // Demo leaderboard must remain visible for every visitor while the real ranking service is not launched.
  const activeRanking = RANKING_DEMO_MODE ? RANKING_DEMO_DATA[rankingMode] : liveRanking;
  const rankingEntries = Array.isArray(activeRanking?.entries)
    ? activeRanking.entries
      .filter((entry) => entry && Number.isInteger(entry.position) && entry.position > 0 && typeof entry.userId === 'string')
      .sort((left, right) => left.position - right.position)
    : [];
  const topEntries = rankingEntries.filter((entry) => entry.position <= 10).slice(0, 10);
  const currentUserId = RANKING_DEMO_MODE && !liveRanking ? 'demo-current-user' : sessionState.principal?.principalId;
  const currentUserEntry = activeRanking?.me && Number.isInteger(activeRanking.me.position) && activeRanking.me.position > 0
    ? { ...activeRanking.me, userId: activeRanking.me.userId ?? currentUserId ?? 'current-user', isCurrentUser: true }
    : null;
  const podiumEntries = [2, 1, 3].map((position) => ({
    position,
    entry: activeRanking?.eligible === false ? null : rankingEntries.find((entry) => entry.position === position) ?? null,
  }));
  const userAlreadyInTopNine = Boolean(currentUserEntry && topEntries.some(
    (entry) => entry.userId === currentUserEntry.userId || entry.position === currentUserEntry.position,
  ));
  const tableEntries = [
    ...topEntries.map((entry) => {
      const isCurrentUser = Boolean(currentUserEntry && (
        entry.userId === currentUserEntry.userId || entry.position === currentUserEntry.position
      ));
      return isCurrentUser
        ? { ...entry, ...currentUserEntry, userId: entry.userId, isCurrentUser: true }
        : { ...entry, isCurrentUser: false };
    }),
    ...(currentUserEntry && !userAlreadyInTopNine ? [currentUserEntry] : []),
  ];
  const rankingModeTabs = [
    { id: '1v1', label: '1vs1' },
    { id: '1vAI', label: '1vsAI' },
    { id: 'quick-battle', label: text.home.quickBattle },
  ];
  const storeVisibleItems = storeTab === 'featured'
    ? STORE_ITEMS.slice(0, 4)
    : STORE_ITEMS.filter((item) => item.group === storeTab);
  const storePreviewItem = STORE_ITEMS.find((item) => item.id === storePreviewId) ?? null;
  const storePreviewCopy = storePreviewItem ? text.store.items[storePreviewItem.id] : null;
  const StorePreviewIcon = storePreviewItem?.Icon ?? Sparkles;
  const accuracy = profile.totalAnswers ? Math.round(profile.correctAnswers / profile.totalAnswers * 100) : 0;
  const playableRun = isPlayableChallenge(run);
  const question = playableRun
    ? getQuestionCopy(language, run.questions[run.questionIndex])
    : null;
  const activeMode = run ? text.modeNames[run.categoryId]?.[run.modeIndex] ?? run.mode : '';

  useEffect(() => {
    if (typeof Audio === 'undefined') return undefined;
    const audio = new Audio(uiClickSoundUrl);
    audio.preload = 'auto';
    audio.volume = 0.32;
    uiClickAudioRef.current = audio;
    return () => {
      audio.pause();
      audio.currentTime = 0;
      uiClickAudioRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    screenRef.current = screen;
    // Each screen starts at its own top edge. Without this, Android can
    // preserve the previous scroll offset and hide the first category rows.
    window.scrollTo(0, 0);
  }, [screen]);

  useEffect(() => {
    const unsubscribe = appSessionLifecycle.subscribe(setSessionState);
    void appSessionLifecycle.initialize();
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!socialHttp) {
      setUnreadNotificationCount(0);
      return undefined;
    }
    let active = true;
    const refreshUnreadCount = async () => {
      try {
        const response = await socialHttp.get('/notifications/unread-count');
        if (active) setUnreadNotificationCount(Number(response?.unreadCount ?? 0));
      } catch {
        // Preserve the last known badge count during transient network failures.
      }
    };
    void refreshUnreadCount();
    const timer = window.setInterval(refreshUnreadCount, 30000);
    return () => { active = false; window.clearInterval(timer); };
  }, [socialHttp, sessionIdentityKey]);

  useEffect(() => {
    if (sessionIdentityRef.current === sessionIdentityKey) return;
    sessionIdentityRef.current = sessionIdentityKey;
    progressionRequestRef.current += 1;
    setProgressionLoading(false);
    setServerProgress(null);
    setRankingByMode({}); setRankingErrorsByMode({}); setRankingLoadingByMode({});
    setProgressionError('');
    onlineMatchmakingAdapterRef.current?.reset();
    onlineMatchmakingAdapterRef.current = null;
    onlineMatchAdapterRef.current?.reset();
    onlineMatchAdapterRef.current = null;
    matchmakingTransitionRef.current = null;
    setMatchmakingView(null);
    setMatchView(null);
    setMatchError('');
    setMatchBusy(false);
    setOnlineAnswerText('');
    if (['matchmaking', 'match-game', 'match-results'].includes(screenRef.current)) {
      setScreen('home');
    }
  }, [sessionIdentityKey]);

  useEffect(() => {
    let disposed = false;
    let listenerHandle = null;
    const processedTokens = new Set();
    const consumeVerificationLink = async (rawUrl) => {
      if (typeof rawUrl !== 'string' || disposed) return;
      let parsed;
      try { parsed = new URL(rawUrl); } catch { return; }
      const appLinkHost = String(import.meta.env.VITE_APP_LINK_HOST ?? '').trim().toLowerCase();
      const isCustomScheme = parsed.protocol === 'nexira:' && parsed.hostname === 'auth';
      const isVerifiedAppLink = parsed.protocol === 'https:'
        && Boolean(appLinkHost)
        && parsed.hostname.toLowerCase() === appLinkHost;
      if (!isCustomScheme && !isVerifiedAppLink) return;
      const token = parsed.searchParams.get('token');
      if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token) || processedTokens.has(token)) return;
      if (parsed.pathname === '/reset-password') {
        processedTokens.add(token);
        setPasswordResetToken(token);
        setScreen('profile');
        return;
      }
      if (parsed.pathname !== '/verify-email') return;
      processedTokens.add(token);
      setScreen('profile');
      try {
        await appSessionLifecycle.initialize();
        if (!disposed) await appSessionLifecycle.verifyEmail(token);
      } catch {
        // Lifecycle publishes a safe error; the one-time token is never logged.
      }
    };
    void CapacitorApp.addListener('appUrlOpen', ({ url }) => {
      void consumeVerificationLink(url);
    }).then((handle) => {
      if (disposed) void handle.remove();
      else listenerHandle = handle;
    }).catch(() => {});
    void CapacitorApp.getLaunchUrl().then((launch) => {
      if (launch?.url) void consumeVerificationLink(launch.url);
    }).catch(() => {});
    return () => {
      disposed = true;
      if (listenerHandle) void listenerHandle.remove();
    };
  }, []);

  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = localeConfig.direction;
    document.title = text.pageTitle;
    document.querySelector('meta[name="description"]')?.setAttribute('content', text.pageDescription);
  }, [language]);

  useEffect(() => {
    let active = true;
    loadLocaleFont(language)
      .catch((error) => console.error('Unable to load the selected locale font.', error))
      .finally(() => { if (active) setFontReady(true); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    // Do not start the splash countdown until both the selected locale font
    // and the actual brand image are ready. Reduced motion disables movement,
    // not the minimum time the brand remains visible.
    if (screen !== 'splash' || !fontReady || !splashImageReady) return undefined;
    const fadeTimer = window.setTimeout(() => setSplashExiting(true), 2250);
    const finishTimer = window.setTimeout(() => {
      setScreen(hasCompletedLanguageSelection() ? 'home' : 'language');
    }, 2750);
    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(finishTimer);
    };
  }, [fontReady, splashImageReady, screen]);

  useEffect(() => {
    if (Capacitor.getPlatform() !== 'android') return undefined;
    let listener;
    let cancelled = false;
    CapacitorApp.addListener('backButton', () => {
      const currentScreen = screenRef.current;
      if (currentScreen === 'settings' && settingsSystemBackRef.current) {
        settingsSystemBackRef.current();
        return;
      }
      if (currentScreen === 'language' && !hasCompletedLanguageSelection()) return;
      if (currentScreen === 'matchmaking') {
        void cancelMatchmakingRef.current?.();
        return;
      }
      if (currentScreen === 'game' || currentScreen === 'match-game') {
        setShowExitConfirm(true);
        return;
      }
      if (currentScreen === 'quick-battle') {
        setScreen('home');
        return;
      }
      if (currentScreen === 'subcategories') {
        runRef.current = null;
        setRun(null);
        setScreen('categories');
        return;
      }
      if (currentScreen === 'match-results') {
        matchAdapterRef.current.reset();
        onlineMatchAdapterRef.current?.reset();
        setMatchView(null);
        setScreen('categories');
        return;
      }
      if (currentScreen === 'home') {
        setShowExitConfirm(true);
        return;
      }
      runRef.current = null;
      setRun(null);
      setScreen(getHardwareBackDestination(currentScreen));
    }).then((registeredListener) => {
      if (cancelled) {
        void registeredListener.remove();
      } else {
        listener = registeredListener;
      }
    }).catch((error) => console.error('Unable to register Android Back handler.', error));
    return () => {
      cancelled = true;
      if (listener) void listener.remove();
    };
  }, []);

  const updateProfile = useCallback((update) => {
    const next = typeof update === 'function' ? update(profileRef.current) : update;
    profileRef.current = next;
    setProfile(next);
    setStorageFailed(!saveProfile(next));
  }, []);

  useEffect(() => {
    const canonicalName = sessionState.profile?.profile?.displayName;
    if (canonicalName && canonicalName !== profileRef.current.playerName) {
      updateProfile((saved) => ({ ...saved, playerName: canonicalName }));
    }
  }, [sessionState.profile, updateProfile]);

  const refreshServerProgression = useCallback(async () => {
    const state = appSessionLifecycle.getState();
    if (!['guest','authenticated'].includes(state.status)) return null;
    const id = ++progressionRequestRef.current; setProgressionLoading(true);
    try { const result = await createProgressionApi(appSessionLifecycle.getHttpClient()).getMyProgress(); if(id!==progressionRequestRef.current)return null; setServerProgress(result); setProgressionError(''); return result; }
    catch(error){if(error?.code!=='SESSION_SUPERSEDED'){setServerProgress(null);setProgressionError(error);}return null;}
    finally{if(id===progressionRequestRef.current)setProgressionLoading(false);}
  }, []);
  const refreshModeRanking = useCallback(async (mode) => {
    const requestSession = appSessionLifecycle.getState();
    if (!['guest', 'authenticated'].includes(requestSession.status)) return null;
    const sessionKey = (state) => `${state.status}:${state.principal?.principalType ?? 'none'}:${state.principal?.principalId ?? 'none'}`;
    const requestSessionKey = sessionKey(requestSession);
    const requestId = (rankingRequestRef.current[mode] ?? 0) + 1;
    rankingRequestRef.current[mode] = requestId;
    const isCurrentRequest = () => {
      const currentSession = appSessionLifecycle.getState();
      return rankingRequestRef.current[mode] === requestId && sessionKey(currentSession) === requestSessionKey;
    };

    setRankingLoadingByMode((value) => ({ ...value, [mode]: true }));
    setRankingErrorsByMode((value) => ({ ...value, [mode]: null }));
    try {
      const result = await createProgressionApi(appSessionLifecycle.getHttpClient()).getModeRanking(mode);
      if (!isCurrentRequest()) return null;
      setRankingByMode((value) => ({ ...value, [mode]: result }));
      return result;
    } catch (error) {
      if (isCurrentRequest() && error?.code !== 'SESSION_SUPERSEDED') {
        setRankingErrorsByMode((value) => ({ ...value, [mode]: error }));
      }
      return null;
    } finally {
      if (isCurrentRequest()) {
        setRankingLoadingByMode((value) => ({ ...value, [mode]: false }));
      }
    }
  }, []);

  useEffect(() => {
    if (['guest', 'authenticated'].includes(sessionState.status)) {
      void refreshServerProgression();
    } else if (['signed-out', 'offline', 'error', 'unsupported'].includes(sessionState.status)) {
      setServerProgress(null);
      setRankingByMode({}); setRankingErrorsByMode({}); setRankingLoadingByMode({});
      setProgressionError('');
    }
  }, [sessionState.status, refreshServerProgression]);

  useEffect(() => { if(screen==='rankings'){void refreshServerProgression();void refreshModeRanking(rankingMode);} else if(screen==='match-results' && onlineMatchAdapterRef.current) void refreshServerProgression(); }, [screen,rankingMode,refreshServerProgression,refreshModeRanking]);

  const navigate = useCallback((destination) => setScreen(destination), []);

  const handleLanguageChange = useCallback(async (value) => {
    if (!getSupportedLocales().some((locale) => locale.code === value)) return;
    if (value === profileRef.current.settings.language && !isInitialLanguageSelection) return;
    const requestId = ++languageChangeRequestRef.current;
    setLanguageChanging(true);
    try {
      const result = await loadLocaleFont(value);
      if (!result.applied || requestId !== languageChangeRequestRef.current) return;
      updateProfile((saved) => ({ ...saved, settings: { ...saved.settings, language: value } }));
      completeLanguageSelection();
      const wasInitialSelection = isInitialLanguageSelection;
      setIsInitialLanguageSelection(false);
      navigate(wasInitialSelection ? 'home' : 'settings');
    } catch (error) {
      console.error('Unable to change the selected locale font.', error);
    } finally {
      if (requestId === languageChangeRequestRef.current) setLanguageChanging(false);
    }
  }, [isInitialLanguageSelection, navigate, updateProfile]);

  const beginChallenge = useCallback((category, mode, modeIndex) => {
    matchAdapterRef.current.reset();
    setMatchView(null);
    setMatchError('');
    if (!category || !Array.isArray(category.modes)
        || !Number.isInteger(modeIndex)
        || category.modes[modeIndex] !== mode
        || !Array.isArray(category.questions)
        || category.questions.length === 0) {
      runRef.current = null;
      setRun(null);
      setScreen('game');
      return;
    }
    const next = createChallenge(category, mode, modeIndex, makeRunId());
    if (!isPlayableChallenge(next)) {
      runRef.current = null;
      setRun(null);
      setScreen('game');
      return;
    }
    runRef.current = next;
    setRun(next);
    setRemaining(next.timeLimit);
    timerRemainingRef.current = next.timeLimit;
    timerQuestionIndexRef.current = 0;
    timerStartedAt.current = Date.now();
    setScreen('game');
  }, []);

  const openMatchedOnlineMatch = useCallback(async (queueState) => {
    const matchId = queueState?.matchId;
    if (!matchId || matchmakingTransitionRef.current === matchId) return;
    matchmakingTransitionRef.current = matchId;
    setMatchBusy(true);
    try {
      const adapter = createOnlineMatchAdapter(createMatchApi(appSessionLifecycle.getHttpClient()));
      onlineMatchAdapterRef.current = adapter;
      const next = await adapter.resume(matchId, {
        mode: '1v1',
        language: queueState.language ?? profileRef.current.settings.language,
        category: queueState.category,
      });
      onlineMatchmakingAdapterRef.current?.reset();
      onlineMatchmakingAdapterRef.current = null;
      setMatchmakingView(null);
      setMatchView(next);
      setOnlineAnswerText('');
      setMatchError('');
      setShowExitConfirm(false);
      setScreen(next.phase === 'complete' ? 'match-results' : 'match-game');
    } catch (error) {
      matchmakingTransitionRef.current = null;
      setMatchError(error);
    } finally {
      setMatchBusy(false);
    }
  }, []);

  const beginMatch = useCallback(async (category, mode) => {
    setMatchBusy(true);
    setMatchError('');
    setShowExitConfirm(false);
    setMatchView(null);
    setMatchmakingView(null);
    onlineMatchAdapterRef.current?.reset();
    onlineMatchAdapterRef.current = null;
    try {
      if (mode === '1vAI') {
        const result = createOfflineOneVsAiChallenge({
          category,
          language: profileRef.current.settings.language,
          runId: makeRunId(),
        });
        if (!result.available) {
          setMatchError({ code: 'OFFLINE_BANK_UNAVAILABLE' });
          setScreen('match-game');
          return;
        }

        matchAdapterRef.current.reset();
        const next = result.challenge;
        runRef.current = next;
        setRun(next);
        setMatchView(null);
        setMatchError('');
        setRemaining(next.timeLimit);
        timerRemainingRef.current = next.timeLimit;
        timerQuestionIndexRef.current = 0;
        timerStartedAt.current = Date.now();
        setShowExitConfirm(false);
        setScreen('game');
        return;
      }

      if (mode === '1v1' && publicOneVsOneEnabled) {
        const adapter = createOnlineMatchmakingAdapter(
          createMatchmakingApi(appSessionLifecycle.getHttpClient()),
        );
        onlineMatchmakingAdapterRef.current = adapter;
        matchmakingTransitionRef.current = null;
        const queue = await adapter.start({
          category: category?.id ?? 'general',
          subcategoryId: category?.subcategoryId,
          language: profileRef.current.settings.language,
        });
        setMatchmakingView({
          ...queue,
          categoryTitle: categoryById(queue.category)?.title ?? category?.title ?? category?.id ?? 'General',
          subcategoryId: queue.subcategoryId ?? category?.subcategoryId ?? null,
        });
        setMatchError('');
        if (queue.status === 'MATCHED' && queue.matchId) {
          await openMatchedOnlineMatch(queue);
        } else {
          setScreen('matchmaking');
        }
        return;
      }
      if (import.meta.env.PROD) {
        if (mode !== '1vAI') {
          throw new Error('Public 1v1 remains disabled until automated and two-device acceptance gates pass.');
        }
        const adapter = createOnlineMatchAdapter(
          createMatchApi(appSessionLifecycle.getHttpClient()),
        );
        onlineMatchAdapterRef.current = adapter;
        const next = await adapter.start({
          category: category?.id ?? 'general',
          subcategoryId: category?.subcategoryId,
          language: profileRef.current.settings.language,
        });
        setMatchView({ ...next, categoryId: category?.id ?? 'general', subcategoryId: category?.subcategoryId ?? null, categoryTitle: getCategoryTitle(profileRef.current.settings.language, category?.id ?? 'general', category?.title ?? category?.id ?? 'General') });
        setOnlineAnswerText('');
        setMatchError('');
        setShowExitConfirm(false);
        setScreen('match-game');
        return;
      }

      // New catalog categories intentionally have no bundled question bank yet.
      // Use a small legacy sample set only for local preview/testing until the
      // live AI question service is integrated; never treat it as production data.
      const localPreviewCategory = Array.isArray(category?.questions) && category.questions.length > 0
        ? category
        : {
            ...category,
            questions: QUESTION_FIXTURES.slice(0, 5),
          };
      const next = matchAdapterRef.current.start({
        category: localPreviewCategory,
        mode,
        matchId: makeRunId(),
        language: profileRef.current.settings.language,
      });
      setMatchView({ ...next, categoryId: category?.id ?? 'general', categoryTitle: category?.title ?? 'General' });
      setMatchError('');
      matchTimerKeyRef.current = `${next.matchId}:${next.roundIndex}:${next.activeParticipantId}`;
      matchTimerRemainingRef.current = next.timeLimit;
      setMatchRemaining(next.timeLimit);
      setShowExitConfirm(false);
      setScreen('match-game');
    } catch (error) {
      if (mode === '1v1' && publicOneVsOneEnabled && onlineMatchmakingAdapterRef.current) {
        try {
          const recovered = await onlineMatchmakingAdapterRef.current.refresh();
          if (recovered?.status === 'WAITING') {
            setMatchmakingView({
              ...recovered,
              categoryTitle: categoryById(recovered.category)?.title ?? category?.title ?? 'General',
            });
            setMatchError('');
            setScreen('matchmaking');
            return;
          }
          if (recovered?.status === 'MATCHED' && recovered.matchId) {
            await openMatchedOnlineMatch(recovered);
            return;
          }
        } catch {
          // Preserve the original start error and allow a safe retry.
        }
      }
      setMatchView(onlineMatchAdapterRef.current?.getView() ?? null);
      setMatchError(error);
      // Keep the obsolete mode/challenge picker out of the competitive flow.
      setScreen(mode === '1v1' ? 'subcategories' : 'match-game');
    } finally {
      setMatchBusy(false);
    }
  }, [openMatchedOnlineMatch, publicOneVsOneEnabled]);

  const cancelMatchmaking = useCallback(async () => {
    const adapter = onlineMatchmakingAdapterRef.current;
    if (!adapter || matchBusy) return;
    setMatchBusy(true);
    setMatchError('');
    try {
      const next = await adapter.cancel();
      setMatchmakingView(next);
      if (next.status === 'MATCHED' && next.matchId) {
        await openMatchedOnlineMatch(next);
      } else {
        adapter.reset();
        onlineMatchmakingAdapterRef.current = null;
        matchmakingTransitionRef.current = null;
        setMatchmakingView(null);
        setScreen('categories');
      }
    } catch (error) {
      setMatchError(error);
    } finally {
      setMatchBusy(false);
    }
  }, [matchBusy, openMatchedOnlineMatch]);

  useEffect(() => {
    if (sessionState.status !== 'signed-out' || screen !== 'matchmaking') return;
    onlineMatchmakingAdapterRef.current?.reset();
    onlineMatchmakingAdapterRef.current = null;
    setMatchmakingView(null);
    setMatchError('');
    setScreen('home');
  }, [screen, sessionState.status]);

  useEffect(() => {
    if (!import.meta.env.PROD && !publicOneVsOneEnabled) return undefined;
    if (!['splash', 'home'].includes(screen)) return undefined;
    if (!['guest', 'authenticated'].includes(sessionState.status)) {
      matchmakingRecoveryPrincipalRef.current = null;
      matchmakingRecoveryAttemptRef.current = 0;
      return undefined;
    }
    const principalId = sessionState.principal?.principalId;
    if (!principalId || matchmakingRecoveryPrincipalRef.current === principalId) return undefined;
    matchmakingRecoveryPrincipalRef.current = principalId;
    let active = true;
    let recoveryCompleted = false;
    let retryTimer;
    const restoreQueue = async () => {
      const adapter = createOnlineMatchmakingAdapter(
        createMatchmakingApi(appSessionLifecycle.getHttpClient()),
      );
      onlineMatchmakingAdapterRef.current = adapter;
      try {
        const next = await adapter.refresh();
        if (!active) return;
        if (!next) throw new Error('The matchmaking recovery endpoint returned no state.');
        if (!['splash', 'home'].includes(screenRef.current)) {
          adapter.reset();
          if (onlineMatchmakingAdapterRef.current === adapter) onlineMatchmakingAdapterRef.current = null;
          return;
        }
        if (next.status === 'MATCHED' && next.matchId) {
          await openMatchedOnlineMatch(next);
          recoveryCompleted = true;
          matchmakingRecoveryAttemptRef.current = 0;
          return;
        }
        if (next.status === 'WAITING' && publicOneVsOneEnabled) {
          setMatchmakingView({
            ...next,
            categoryTitle: getCategoryTitle(language, next.category, categoryById(next.category)?.title ?? next.category ?? 'General'),
          });
          setScreen('matchmaking');
          recoveryCompleted = true;
          matchmakingRecoveryAttemptRef.current = 0;
          return;
        }
        if (next.status === 'WAITING') {
          const cancelled = await adapter.cancel();
          if (cancelled?.status === 'MATCHED' && cancelled.matchId) {
            await openMatchedOnlineMatch(cancelled);
            recoveryCompleted = true;
            matchmakingRecoveryAttemptRef.current = 0;
            return;
          }
        }
        adapter.reset();
        if (onlineMatchmakingAdapterRef.current === adapter) onlineMatchmakingAdapterRef.current = null;

        // 1vAI matches have no matchmaking queue entry. Recover the server-owned
        // active match by the current authenticated principal after cold startup.
        if (!active || !['splash', 'home'].includes(screenRef.current)) return;
        const matchApi = createMatchApi(appSessionLifecycle.getHttpClient());
        const activeAiMatch = await matchApi.getActiveAiMatch();
        if (!active || !['splash', 'home'].includes(screenRef.current)) return;
        if (!activeAiMatch?.id) {
          recoveryCompleted = true;
          matchmakingRecoveryAttemptRef.current = 0;
          return;
        }
        const matchAdapter = createOnlineMatchAdapter(matchApi);
        onlineMatchAdapterRef.current = matchAdapter;
        const restored = await matchAdapter.resume(activeAiMatch.id, {
          mode: '1vAI',
          language: profileRef.current.settings.language,
        });
        if (!active || !['splash', 'home'].includes(screenRef.current)) {
          matchAdapter.reset();
          if (onlineMatchAdapterRef.current === matchAdapter) onlineMatchAdapterRef.current = null;
          return;
        }
        setMatchView({ ...restored, categoryId: 'general', categoryTitle: 'General' });
        setOnlineAnswerText('');
        setMatchError('');
        setScreen(restored.phase === 'complete' ? 'match-results' : 'match-game');
        recoveryCompleted = true;
        matchmakingRecoveryAttemptRef.current = 0;
      } catch {
        adapter.reset();
        if (onlineMatchmakingAdapterRef.current === adapter) onlineMatchmakingAdapterRef.current = null;
        if (active && ['splash', 'home'].includes(screenRef.current)) {
          const attempt = Math.min(matchmakingRecoveryAttemptRef.current + 1, 6);
          matchmakingRecoveryAttemptRef.current = attempt;
          const delayMs = Math.min(1_000 * (2 ** (attempt - 1)), 30_000);
          retryTimer = window.setTimeout(() => {
            if (!active) return;
            matchmakingRecoveryPrincipalRef.current = null;
            setMatchmakingRecoveryRetry((current) => current + 1);
          }, delayMs);
        }
      }
    };
    void restoreQueue();
    return () => {
      active = false;
      if (retryTimer) window.clearTimeout(retryTimer);
      if (!recoveryCompleted && matchmakingRecoveryPrincipalRef.current === principalId) {
        matchmakingRecoveryPrincipalRef.current = null;
      }
    };
  }, [language, matchmakingRecoveryRetry, openMatchedOnlineMatch, publicOneVsOneEnabled, screen, sessionState.principal?.principalId, sessionState.status]);

  const handleMatchOption = useCallback(async (optionId) => {
    try {
      if (onlineMatchAdapterRef.current) {
        setMatchBusy(true);
        const next = await onlineMatchAdapterRef.current.submitAnswer(optionId);
        setMatchView(next);
        if (next.phase === 'complete') setScreen('match-results');
        return;
      }
      const current = matchAdapterRef.current.getView();
      if (!current || current.phase !== 'question') return;
      const elapsedMs = Math.min(
        current.timeLimit * 1000,
        Math.max(0, (current.timeLimit - matchTimerRemainingRef.current) * 1000),
      );
      const next = matchAdapterRef.current.submitOption(optionId, elapsedMs);
      setMatchView(next);
      if (next.status === 'complete') setScreen('match-results');
    } catch (error) {
      setMatchView(onlineMatchAdapterRef.current?.getView() ?? matchAdapterRef.current.getView());
      setMatchError(error);
    } finally {
      setMatchBusy(false);
    }
  }, []);

  const handleOnlineAnswer = useCallback(async () => {
    const adapter = onlineMatchAdapterRef.current;
    if (!adapter || matchBusy) return;
    setMatchBusy(true);
    setMatchError('');
    try {
      const next = await adapter.submitAnswer(onlineAnswerText);
      setMatchView(next);
      setOnlineAnswerText('');
      if (next.phase === 'complete') setScreen('match-results');
    } catch (error) {
      setMatchView(adapter.getView());
      setMatchError(error);
    } finally {
      setMatchBusy(false);
    }
  }, [matchBusy, onlineAnswerText]);

  const handleMatchTimeout = useCallback(async () => {
    try {
      if (onlineMatchAdapterRef.current) {
        const next = await onlineMatchAdapterRef.current.refresh();
        if (next) setMatchView(next);
        if (next?.phase === 'complete') setScreen('match-results');
        return;
      }
      const next = matchAdapterRef.current.submitNoResponse();
      setMatchView(next);
      if (next.status === 'complete') setScreen('match-results');
    } catch (error) {
      setMatchView(onlineMatchAdapterRef.current?.getView() ?? matchAdapterRef.current.getView());
      setMatchError(error);
    }
  }, []);

  const continueMatch = useCallback(async () => {
    try {
      const next = onlineMatchAdapterRef.current
        ? await onlineMatchAdapterRef.current.continue()
        : matchAdapterRef.current.continue();
      setMatchView(next);
      setMatchError('');
      if (next?.phase === 'complete') setScreen('match-results');
    } catch (error) {
      setMatchError(error);
    }
  }, []);

  const leaveMatch = useCallback((destination = 'categories') => {
    matchAdapterRef.current.reset();
    onlineMatchAdapterRef.current?.reset();
    onlineMatchAdapterRef.current = null;
    setMatchView(null);
    setMatchError('');
    setOnlineAnswerText('');
    setMatchBusy(false);
    setShowExitConfirm(false);
    setScreen(destination);
  }, []);

  const handleAnswer = useCallback((answerIndex, timedOut = false) => {
    const current = runRef.current;
    if (!current || current.status !== 'active' || current.lastAnswer) return;
    const question = current.questions[current.questionIndex];
    if (!question || !Array.isArray(question.options)) return;
    if (!timedOut && !isValidAnswer(question, answerIndex)) return;
    const elapsed = timedOut
      ? current.timeLimit
      : Math.min(current.timeLimit, Math.max(0, current.timeLimit - timerRemainingRef.current));
    const expired = timedOut || elapsed >= current.timeLimit;
    const next = recordAnswer(current, expired ? null : answerIndex, elapsed, expired);
    if (next === current) return;
    runRef.current = next;
    setRun(next);
    setRemaining(remainingTime(current.timeLimit, elapsed));
  }, []);

  const finishOrAdvance = useCallback(() => {
    const current = runRef.current;
    const next = advanceChallenge(current);
    if (next === current) return;
    runRef.current = next;
    setRun(next);
    if (next.status === 'complete') {
      updateProfile((saved) => awardRun(saved, next));
      setScreen('results');
    }
  }, [updateProfile]);

  useEffect(() => {
    const syncVisibility = () => setIsPageVisible(!document.hidden);
    document.addEventListener('visibilitychange', syncVisibility);
    return () => document.removeEventListener('visibilitychange', syncVisibility);
  }, []);

  useEffect(() => {
    if (screen !== 'game' || !run || run.status !== 'active' || run.lastAnswer || showExitConfirm || !isPageVisible) return undefined;
    if (timerQuestionIndexRef.current !== run.questionIndex) {
      timerQuestionIndexRef.current = run.questionIndex;
      timerRemainingRef.current = run.timeLimit;
    }
    const started = Date.now();
    const startingRemaining = timerRemainingRef.current;
    timerStartedAt.current = started;
    const interval = window.setInterval(() => {
      const timeLeft = remainingTime(startingRemaining, (Date.now() - started) / 1000);
      timerRemainingRef.current = timeLeft;
      setRemaining(timeLeft);
      if (timeLeft <= 0) {
        window.clearInterval(interval);
        handleAnswer(null, true);
      }
    }, 100);
    return () => window.clearInterval(interval);
  }, [handleAnswer, isPageVisible, run?.lastAnswer, run?.questionIndex, run?.runId, run?.status, run?.timeLimit, screen, showExitConfirm]);

  useEffect(() => {
    if (screen !== 'game' && screen !== 'match-game' && screen !== 'matchmaking') return undefined;
    window.history.pushState({ nexiraGame: true }, '', window.location.href);
    const handleHardwareBack = () => {
      if (screenRef.current === 'matchmaking') {
        void cancelMatchmakingRef.current?.();
        window.history.pushState({ nexiraGame: true }, '', window.location.href);
        return;
      }
      setShowExitConfirm(true);
      window.history.pushState({ nexiraGame: true }, '', window.location.href);
    };
    window.addEventListener('popstate', handleHardwareBack);
    return () => window.removeEventListener('popstate', handleHardwareBack);
  }, [screen]);

  useEffect(() => {
    if (screen !== 'match-game' || matchView?.phase !== 'question'
        || showExitConfirm || !isPageVisible) return undefined;
    const timerKey = `${matchView.matchId}:${matchView.roundId ?? matchView.roundIndex}:${matchView.activeParticipantId ?? ''}`;
    if (matchTimerKeyRef.current !== timerKey) {
      matchTimerKeyRef.current = timerKey;
      matchTimerRemainingRef.current = matchView.timeLimit;
    }
    const started = Date.now();
    const startingRemaining = matchTimerRemainingRef.current;
    const interval = window.setInterval(() => {
      const timeLeft = matchView.deadlineAt
        ? Math.max(0, (Date.parse(matchView.deadlineAt) - Date.now()) / 1000)
        : remainingTime(startingRemaining, (Date.now() - started) / 1000);
      matchTimerRemainingRef.current = timeLeft;
      setMatchRemaining(timeLeft);
      if (timeLeft <= 0) {
        window.clearInterval(interval);
        void handleMatchTimeout();
      }
    }, 100);
    return () => window.clearInterval(interval);
  }, [handleMatchTimeout, isPageVisible, matchView?.activeParticipantId, matchView?.deadlineAt, matchView?.matchId, matchView?.phase, matchView?.roundId, matchView?.roundIndex, matchView?.timeLimit, screen, showExitConfirm]);

  useEffect(() => {
    const adapter = onlineMatchAdapterRef.current;
    if (screen !== 'match-game' || !adapter || matchView?.phase !== 'question'
        || showExitConfirm || !isPageVisible) return undefined;
    let active = true;
    let inFlight = false;
    const synchronizeScoreboard = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const next = await adapter.refreshLiveScoreboard();
        if (active && next) setMatchView(next);
      } catch {
        // Keep the last server-confirmed scores visible during transient network failures.
      } finally {
        inFlight = false;
      }
    };
    void synchronizeScoreboard();
    const interval = window.setInterval(synchronizeScoreboard, 1000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [isPageVisible, matchView?.matchId, matchView?.phase, screen, showExitConfirm]);

  useEffect(() => {
    const adapter = onlineMatchAdapterRef.current;
    if (screen !== 'match-game' || !adapter || !matchView
        || !['waiting-question', 'waiting-result', 'submitting', 'submission-error'].includes(matchView.phase)) {
      return undefined;
    }
    let active = true;
    let inFlight = false;
    const synchronize = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const next = await adapter.refresh();
        if (active && next) {
          setMatchView(next);
          if (next.phase === 'complete') setScreen('match-results');
        }
      } catch (error) {
        if (active) {
          setMatchView(adapter.getView());
          setMatchError(error);
        }
      } finally {
        inFlight = false;
      }
    };
    void synchronize();
    const interval = window.setInterval(synchronize, 1000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [screen, matchView?.matchId, matchView?.phase]);

  useEffect(() => {
    const adapter = onlineMatchmakingAdapterRef.current;
    if (screen !== 'matchmaking' || !adapter) return undefined;
    let active = true;
    let inFlight = false;
    const synchronize = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const next = await adapter.refresh();
        if (active && next) {
          setMatchmakingView((previous) => ({
            ...next,
            categoryTitle: getCategoryTitle(language, next.category, categoryById(next.category)?.title ?? previous?.categoryTitle ?? 'General'),
          }));
          if (next.status === 'MATCHED' && next.matchId) {
            await openMatchedOnlineMatch(next);
          } else if (['CANCELLED', 'EXPIRED', 'NOT_QUEUED'].includes(next.status)) {
            adapter.reset();
            onlineMatchmakingAdapterRef.current = null;
            setMatchError(text.match.matchmakingEnded);
            setScreen('categories');
          }
        }
      } catch (error) {
        if (active) setMatchError(error);
      } finally {
        inFlight = false;
      }
    };
    void synchronize();
    const interval = window.setInterval(synchronize, 1000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [language, openMatchedOnlineMatch, screen]);

  useEffect(() => {
    if (screen !== 'game' || !run?.lastAnswer || run.status !== 'active') return undefined;
    const advanceTimer = window.setTimeout(() => {
      finishOrAdvance();
    }, 650);
    return () => window.clearTimeout(advanceTimer);
  }, [finishOrAdvance, run?.lastAnswer, run?.questionIndex, run?.status, screen]);

  const category = run ? (run.category ?? categoryById(run.categoryId)) : null;
  const currentAnswer = run?.lastAnswer;

  return <div
    className={`app-shell${prefersReducedMotion ? ' reduced-motion' : ''}`}
    data-screen={screen}
    data-session-state={sessionState.status}
    dir={localeConfig.direction}
    onClickCapture={(event) => {
      if (profileRef.current.settings.sound && isUiClickTarget(event.target)) {
        playUiClick(uiClickAudioRef.current);
      }

      // Delegate offline subcategory selection at the app shell. This keeps
      // the match-entry action reliable on Android WebView touch interactions.
      const subcategoryButton = event.target.closest?.('[data-nexira-subcategory]');
      if (!subcategoryButton) return;
      const selectedCategory = run?.category
        ?? CATEGORY_CATALOG.find((item) => item.id === run?.categoryId)
        ?? null;
      if (!selectedCategory) return;

      const subcategoryId = subcategoryButton.dataset.nexiraSubcategory;
      const selected = { ...selectedCategory, subcategoryId };
      const pendingMode = run?.pendingMode;
      runRef.current = { ...run, categoryId: selectedCategory.id, category: selected, subcategoryId };
      setRun(runRef.current);
      void beginMatch(selected, pendingMode ?? '1vAI');
    }}
    style={{ '--page-background-image': `var(--background-${screen}, var(--nexira-background-image))` }}
  >
    <div className="ambient ambient--one" />
    <div className="ambient ambient--two" />
    {screen !== 'game' && screen !== 'match-game' && screen !== 'matchmaking' && screen !== 'quick-battle' && screen !== 'home' && screen !== 'categories' && screen !== 'notifications' && screen !== 'friends' && <header className="topbar">
      <button className="brand-button" onClick={() => navigate('home')} aria-label={text.navHome}><Brand /></button>
      {screen === 'rankings'
        ? <button className="ranking-header-back" onClick={() => navigate('home')} aria-label={text.homeLabel}><ArrowLeft size={20} /></button>
        : screen === 'settings'
          ? <button className="settings-topbar-back" onClick={() => settingsSystemBackRef.current?.()} aria-label={text.back}><ArrowLeft size={20} /></button>
          : <button className="top-profile" onClick={() => navigate('profile')} aria-label={text.profile}>
              <span className="top-profile-avatar"><UserRound size={17} /></span>
              <span className="top-profile-copy"><span>{text.levelAbbr} {displayLevel}</span><i className="mini-xp"><i style={{ width: `${displayProgressPercent}%` }} /></i></span>
            </button>}
    </header>}

    {screen === 'splash' && <div className={`nexira-splash${splashExiting ? ' nexira-splash--exiting' : ''}${prefersReducedMotion ? ' nexira-splash--reduced-motion' : ''}`} role="status" aria-label="NEXIRA">
      <div className="splash-orbit splash-orbit--outer" />
      <div className="splash-orbit splash-orbit--inner" />
      <div className="splash-content">
        <div className="splash-logo-motion">
          <img
            className="splash-logo-image"
            src="/assets/nexira-splash-logo.png"
            alt="NEXIRA — Play, Compete, Win"
            draggable="false"
            onLoad={() => setSplashImageReady(true)}
            onError={() => setSplashImageReady(true)}
          />
        </div>
        <span className="splash-loader" aria-hidden="true"><i /><i /><i /></span>
      </div>
    </div>}

    {screen === 'quick-battle' && <QuickBattleScreen
      language={language}
      text={text}
      sessionReady={['guest', 'authenticated'].includes(sessionState.status)}
      sessionStatus={sessionState.status}
      sessionErrorCode={sessionState.error?.code}
      http={['guest', 'authenticated'].includes(sessionState.status) ? appSessionLifecycle.getHttpClient() : null}
      onRetrySession={() => appSessionLifecycle.retry()}
      onExit={() => setScreen('home')}
    />}

    {screen === 'home' && <ScreenFrame className="home-screen home-reference-screen">
      <header className="reference-header">
        <div className="reference-brand-button" aria-label={`${text.navHome} · NEXIRA`}>
          <Brand />
          <span className="reference-tagline">{text.brandTagline}</span>
        </div>
        <div className="reference-header-actions">
          <button className="reference-icon-button reference-notification-button" onClick={() => navigate('notifications')} aria-label="Notifications">
            <Bell size={22} />
            {unreadNotificationCount > 0 && <span className="reference-notification-badge">{unreadNotificationCount > 99 ? '99+' : unreadNotificationCount}</span>}
          </button>
        </div>
      </header>

      <section className="reference-player-panel" aria-label={text.navRanks}>
        <img className="reference-player-frame" src="/ranking-card.png" alt="" aria-hidden="true" draggable="false" />
        <button className="reference-avatar" onClick={() => navigate('profile')} aria-label={text.profile}>
          <UserRound size={34} />
        </button>
        <button className="reference-player-info" type="button" onClick={() => navigate('rankings')} aria-label={text.navRanks}>
          <strong>{playerName}</strong>
          <span className="reference-level">Level {displayLevel}</span>
          <div className="reference-xp-row">
            <span className="reference-xp-track" role="progressbar" aria-label="Level progress"
              aria-valuemin={0} aria-valuemax={100}
              aria-valuenow={Math.max(0, Math.min(100, Number(displayProgressPercent) || 0))}>
              <i style={{ width: `${Math.max(0, Math.min(100, Number(displayProgressPercent) || 0))}%` }} />
            </span>
            <small>{Number(displayXp ?? 0).toLocaleString(localeConfig.intlLocale)} / {Number(threshold ?? 0).toLocaleString(localeConfig.intlLocale)} XP</small>
          </div>
        </button>
      </section>

      <section className="reference-mode-grid" aria-label={text.home.matchModes}>
        <button
          className="reference-mode-card reference-mode-card--duel reference-mode-card--image-only"
          onClick={() => { setEntryMatchMode('1v1'); navigate('categories'); }}
          aria-label="1vs1"
        >
          <img className="reference-mode-full-image" src="/new-1vs1.png" alt="1vs1" draggable="false" />
        </button>
        <button
          className="reference-mode-card reference-mode-card--ai reference-mode-card--image-only"
          onClick={() => { setEntryMatchMode('1vAI'); navigate('categories'); }}
          aria-label="1vsAI"
        >
          <img className="reference-mode-full-image" src="/1vsAi.png" alt="1vsAI" draggable="false" />
        </button>
      </section>

      <button className="reference-quick-battle reference-quick-battle--image-only" onClick={() => {
        setScreen('quick-battle');
      }} aria-label={text.home.quickBattle}>
        <img className="reference-quick-battle-full-image" src="/Battle.png" alt={text.home.quickBattle} draggable="false" />
      </button>

      <HomePromotionCarousel reducedMotion={prefersReducedMotion} />
    </ScreenFrame>}

    {screen === 'notifications' && <NotificationsScreen
      http={socialHttp}
      language={language}
      onBack={() => navigate('home')}
      onNavigate={(destination, view) => {
        if (destination === 'friends') {
          setFriendsInitialTab(view ?? 'friends');
          navigate('friends');
        } else {
          navigate(destination);
        }
      }}
      onUnreadCountChange={setUnreadNotificationCount}
    />}

    {screen === 'friends' && <FriendsScreen
      http={socialHttp}
      language={language}
      sessionState={sessionState}
      initialTab={friendsInitialTab}
      onBack={() => navigate('profile')}
      onNavigateProfile={() => navigate('profile')}
    />}

    {screen === 'categories' && <ScreenFrame className="categories-screen">
      <div className="category-brand"><Brand /></div>
      <header className="category-page-header">
        <h1>{text.categoryTitle} <span>{text.categoryAccent}</span></h1>
        <button className="category-back-button" onClick={() => navigate('home')} aria-label={text.back}>
          <ArrowLeft size={19} />
        </button>
      </header>
      <GlassPanel variant="feature" className="category-selection-panel">
        <div className="category-grid">
        {CATEGORY_CATALOG.map((item) => {
          const Icon = CATEGORY_ICONS[item.icon] ?? Activity;
          return <button key={item.id} className={`category-tile tone-${item.tone}`} onClick={() => {
            if (entryMatchMode) {
              const selectedMode = entryMatchMode;
              setEntryMatchMode(null);
              setRun({ categoryId: item.id, category: item, pendingMode: selectedMode });
              setScreen('subcategories');
              return;
            }
            runRef.current = null;
            setRun({ categoryId: item.id, category: item });
            setScreen('subcategories');
          }}>
            <span className="tile-icon"><Icon size={19} /></span>
            <strong>{getCategoryTitle(language, item.id, item.id)}</strong>
          </button>;
        })}
        </div>
      </GlassPanel>
    </ScreenFrame>}


    {screen === 'subcategories' && (() => {
      const selectedCategory = run?.category ?? CATEGORY_CATALOG.find((item) => item.id === run?.categoryId) ?? null;
      if (!selectedCategory) return <ScreenFrame className="categories-screen"><GlassPanel><p className="empty-state">{text.challengeUnavailable}</p><button className="secondary-action" onClick={() => navigate('categories')}>{text.back}</button></GlassPanel></ScreenFrame>;
      const Icon = CATEGORY_ICONS[selectedCategory.icon] ?? Activity;
      return <ScreenFrame className="categories-screen subcategories-screen">
        <button className="back-link" onClick={() => navigate('categories')}><ArrowLeft size={15} /> {text.back}</button>
        <ScreenHeading eyebrow={getCategoryTitle(language, selectedCategory.id, selectedCategory.title).toUpperCase()} title={text.subcategoryTitle} accent={text.subcategoryAccent} description={text.subcategoryDescription} />
        <GlassPanel variant="feature" className="category-selection-panel">
          <div className={`mode-category-card tone-${selectedCategory.tone}`}>
            <span className={`tile-icon tone-${selectedCategory.tone}`}><Icon size={22} /></span>
            <span><strong>{getCategoryTitle(language, selectedCategory.id, selectedCategory.title)}</strong><small>{text.categorySubcategories[selectedCategory.id]?.[run?.subcategoryId] ?? text.categorySubtitles[selectedCategory.id] ?? selectedCategory.subtitle}</small></span>
          </div>
          <div className="category-grid subcategory-grid">
            {selectedCategory.subcategories.map((subcategoryId, index) => (
              <button
                key={subcategoryId}
                type="button"
                data-nexira-subcategory={subcategoryId}
                className={`category-tile tone-${selectedCategory.tone}`}
              >
                <span className="tile-top"><span className="tile-index">0{index + 1}</span><span className="tile-arrow"><ChevronRight size={16} /></span></span>
                <strong>{text.categorySubcategories[selectedCategory.id]?.[subcategoryId] ?? subcategoryId}</strong>
              </button>
            ))}
          </div>
        </GlassPanel>
      </ScreenFrame>;
    })()}

    {screen === 'matchmaking' && <ScreenFrame className="categories-screen matchmaking-screen">
      <ScreenHeading
        eyebrow={text.match.competitiveOnline}
        title={text.match.findingOpponent}
        accent="1vs1"
        description={text.match.matchmakingDescription}
      />
      <GlassPanel variant="feature" className="matchmaking-panel">
        <div className="matchmaking-search-state" role="status" aria-live="polite">
          <span className="live-dot" />
          <strong>{text.match.searchActive}</strong>
          <small>
            {matchmakingView?.categoryTitle ?? (text.match.selectedCategory)}
            {' · '}
            {text.match.language}: {getLocaleConfig(matchmakingView?.language ?? language).nativeName}
          </small>
          <p>{text.match.queueRecovery}</p>
        </div>
        {matchError && <p className="empty-state" role="alert">{getLocalizedApiError(matchError, text.account)}</p>}
        <button className="secondary-action" disabled={matchBusy} onClick={() => { void cancelMatchmaking(); }}>
          {text.match.cancelSearch}
        </button>
      </GlassPanel>
    </ScreenFrame>}

    {screen === 'game' && <ScreenFrame className="challenge-screen">
      {!playableRun || !question ? <GlassPanel variant="feature" className="game-error-panel" role="alert">
        <span className="game-error-icon"><Activity size={21} /></span>
        <h1>{text.challengeUnavailable}</h1>
        <p>{text.invalidChallenge}</p>
        <button className="primary-button" onClick={() => {
          const selectedCategory = run?.category ?? CATEGORY_CATALOG.find((item) => item.id === run?.categoryId) ?? categoryById(run?.categoryId);
          const selection = selectedCategory ? { categoryId: selectedCategory.id, category: selectedCategory, subcategoryId: run?.subcategoryId } : null;
          runRef.current = null;
          setRun(selection);
          navigate(selection ? 'subcategories' : 'categories');
        }}>
          <span className="primary-label">{text.backToChallenges}</span><ArrowRight className="primary-arrow" size={17} />
        </button>
      </GlassPanel> : <>
      <div className="challenge-head">
        <button className="back-link" onClick={() => setShowExitConfirm(true)}><ArrowLeft size={15} /> {text.backToChallenges}</button>
        <p>{category?.title ?? run.categoryTitle} <span>·</span> {activeMode}</p>
      </div>
      <div className="gameplay-hud">
        <div className="arena-timer">
          <div className={`arena-timer-ring${remaining <= 5 ? ' arena-timer-ring--urgent' : ''}`} style={{ '--timer-progress': `${Math.max(0, Math.min(100, remaining / run.timeLimit * 100))}%` }} role="timer" aria-label={formatCopy(text.timerLabel, { label: text.timeRemaining, seconds: `${Math.ceil(remaining)} ${text.secondsUnit}` }, language)}>
            <span><small>{text.timeRemaining}</small><strong>{Math.ceil(remaining)}<i>{text.secondsShort}</i></strong></span>
          </div>
        </div>
        <div className="combatant-pair">
          <GlassPanel variant="feature" className="combatant-card combatant-card--player">
            <span className="combatant-avatar"><UserRound size={18} /></span>
            <span className="combatant-copy"><small>{text.navProfile}</small><strong>{playerName}</strong><i>{text.level} {profile.level}</i></span>
            <span className="combatant-score"><small>{text.score}</small><strong>{run.score}</strong><i>{text.correctAnswers}: {run.correct} · {text.incorrect}: {run.answers.filter((answer) => !answer.correct).length}</i></span>
          </GlassPanel>
          {run.questionSource !== 'offline-bank' && <>
            <span className="combatant-divider" aria-hidden="true">{text.versus}</span>
            <GlassPanel variant="feature" className="combatant-card combatant-card--solo">
              <span className="combatant-avatar"><Activity size={18} /></span>
              <span className="combatant-copy"><small>{text.localSession}</small><strong>{text.soloTraining}</strong><i>{text.localOnly}</i></span>
            </GlassPanel>
          </>}
        </div>
      </div>
      <GlassPanel variant="feature" className="question-panel">
        <div className="question-panel-top">
          <span><span className="live-dot" /> {text.round} <i>{String(run.questionIndex + 1).padStart(2, '0')} / {String(run.total).padStart(2, '0')}</i></span>
        </div>
        <div className="round-track" aria-label={formatCopy(text.answeredProgress, { answered: run.answers.length, total: run.total }, language)}>
          {run.questions.map((_, index) => <i key={index} className={index < run.answers.length ? (run.answers[index].correct ? 'round-correct' : 'round-wrong') : ''} />)}
        </div>
        {run.questions[run.questionIndex].imageAsset && <img
          className="question-media"
          src={`/${run.questions[run.questionIndex].imageAsset}`}
          alt={question.prompt}
          loading="eager"
          style={{ display: 'block', width: '100%', maxHeight: 230, objectFit: 'contain', margin: '0 auto 18px', borderRadius: 14 }}
        />}
        <div className="question-copy">
          <span className="question-kicker"><Sparkles size={13} /> {text.chooseAnswer} <i>·</i> {text.answerHelp}</span>
          <h2>{question.prompt}</h2><p>{activeMode.toUpperCase()}</p>
        </div>
        <div className="answer-list">
          {question.options.map((option, index) => {
            const selected = currentAnswer?.answerIndex === index;
            const correct = currentAnswer?.correctIndex === index;
            const className = currentAnswer
              ? `answer-button${correct ? ' answer-button--correct' : selected ? ' answer-button--wrong' : ''}`
              : 'answer-button';
            return <button className={className} key={`${run.questionIndex}-${index}`} disabled={Boolean(currentAnswer)} onClick={() => handleAnswer(index)}>
              <span className="answer-key">{String.fromCharCode(65 + index)}</span><span className="answer-text">{option}</span>
              {currentAnswer && correct && <Check size={17} />}
            </button>;
          })}
        </div>
        {currentAnswer && <div className={`answer-feedback ${currentAnswer.correct ? 'feedback--correct' : 'feedback--wrong'}`} role="status">
          <strong>{currentAnswer.timedOut ? text.timedOut : currentAnswer.correct ? text.correct : text.incorrect}</strong>
          {!currentAnswer.correct && <span>{text.correct}: {question.options[currentAnswer.correctIndex]}</span>}
          <span>{currentAnswer.points > 0 ? `+${currentAnswer.points}` : currentAnswer.points} {text.score.toLowerCase()}{currentAnswer.speedBonus > 0 && ` · +${currentAnswer.speedBonus} ${text.speedBonus.toUpperCase()}`}</span>
        </div>}
        {currentAnswer && run.questions[run.questionIndex].explanation && <p className="challenge-note">{run.questions[run.questionIndex].explanation}</p>}
        {currentAnswer && <p className="challenge-note" role="status">{text.continue}…</p>}
      </GlassPanel>
      </>}
    </ScreenFrame>}

    {screen === 'match-game' && <ScreenFrame className="challenge-screen">
      {!matchView ? <GlassPanel variant="feature" role="alert">
        <p>{matchError?.code === 'OFFLINE_BANK_UNAVAILABLE' ? text.match.unavailable : matchError ? getLocalizedApiError(matchError, text.account) : text.match.unavailable}</p>
        <button className="secondary-action" onClick={() => {
          const selectedCategory = run?.category ?? CATEGORY_CATALOG.find((item) => item.id === run?.categoryId) ?? categoryById(run?.categoryId);
          if (selectedCategory) void beginMatch({ ...selectedCategory, subcategoryId: run?.subcategoryId }, '1vAI');
          else leaveMatch('categories');
        }}>{text.match.retry}</button>
        <button className="secondary-action" onClick={leaveMatch}>{text.back}</button>
      </GlassPanel> : <>
        <div className="challenge-head">
          <button className="back-link" onClick={() => setShowExitConfirm(true)}><ArrowLeft size={15} /> {text.backToChallenges}</button>
          <p>{matchView.isOnline ? `${matchView.mode === '1v1' ? '1vs1' : '1vsAI'} · ONLINE` : matchView.mode === '1v1' ? '1vs1 · ' + text.match.localPreview : '1vsAI · ' + text.match.localPreview} <span>·</span> {matchView.isOnline ? (text.match.serverMatch) : text.localOnly}</p>
        </div>
        {matchError && <p className="empty-state" role="alert">{getLocalizedApiError(matchError, text.account)}</p>}
        {['waiting-question', 'waiting-result', 'submitting'].includes(matchView.phase) && <GlassPanel variant="feature" className="question-panel" role="status">
          <span className="eyebrow"><span className="live-dot" /> {matchView.phase === 'submitting'
            ? (text.match.submittingAnswer)
            : matchView.phase === 'waiting-result'
              ? (text.match.waitingForJudge)
              : (text.match.preparingQuestion)}</span>
          <h2>{matchView.phase === 'waiting-result'
            ? (text.match.answersBeingJudged)
            : matchView.phase === 'submitting'
              ? (text.match.answerSendingSecurely)
              : (text.match.aiPreparingMatch)}</h2>
          <p className="panel-note">{text.match.matchStateBackend}</p>
        </GlassPanel>}
        {matchView.phase === 'submission-error' && <GlassPanel variant="feature" className="question-panel" role="alert">
          <h2>{matchView.error?.status === 409 || matchError?.status === 409
            ? text.match.submissionNeedsSync
            : text.match.submissionNeedsRetry}</h2>
          <p>{getLocalizedApiError(matchError || matchView.error, text.account)}</p>
          {matchView.error?.status !== 409 && matchError?.status !== 409 && <button className="primary-button" disabled={matchBusy} onClick={() => {
            setMatchBusy(true);
            void onlineMatchAdapterRef.current?.retrySubmission()
              .then((next) => { setMatchView(next); setMatchError(''); })
              .catch((error) => { setMatchView(onlineMatchAdapterRef.current?.getView() ?? null); setMatchError(error); })
              .finally(() => setMatchBusy(false));
          }}><span className="primary-label">{text.match.retrySameAnswer}</span></button>}
          <button className={matchView.error?.status === 409 || matchError?.status === 409 ? "primary-button" : "secondary-action"} disabled={matchBusy} onClick={() => { void onlineMatchAdapterRef.current?.refresh().then((next) => { setMatchView(next); setMatchError(''); }).catch((error) => { setMatchView(onlineMatchAdapterRef.current?.getView() ?? null); setMatchError(error); }); }}>
            {text.match.checkServerStatus}
          </button>
        </GlassPanel>}
        {matchView.phase === 'error' && <GlassPanel variant="feature" className="question-panel" role="alert">
          <h2>{text.match.syncPaused}</h2>
          <p>{getLocalizedApiError(matchError || matchView.error, text.account)}</p>
          <button className="primary-button" onClick={() => {
            void onlineMatchAdapterRef.current?.refresh()
              .then((next) => { setMatchView(next); if (next?.phase === 'complete') setScreen('match-results'); })
              .catch((error) => setMatchError(error));
          }}><span className="primary-label">{text.match.retrySynchronization}</span></button>
        </GlassPanel>}
        {matchView.phase === 'handoff' && <GlassPanel variant="feature" className="question-panel">
          <span className="eyebrow">{text.match.nextTurn}</span>
          <h2>{text.match.passDevice}</h2>
          <p>{matchView.participants.find(({ id }) => id === matchView.activeParticipantId)?.displayName}</p>
          <button className="primary-button" onClick={continueMatch}><span className="primary-label">{text.match.ready}</span><ArrowRight className="primary-arrow" size={18} /></button>
        </GlassPanel>}
        {matchView.phase === 'round-summary' && <GlassPanel variant="feature" className="question-panel">
          <span className="eyebrow">{text.round} {matchView.roundIndex} / {matchView.totalRounds}</span>
          <h2>{text.match.roundResults}</h2>
          <div className="results-stats">
            {matchView.roundSummary.map((result) => {
              const participant = matchView.participants.find(({ id }) => id === result.participantId);
              return <StatCard key={result.participantId} icon={result.decision === 'correct' ? Check : Activity}
                label={participant?.displayName ?? ''} value={`${result.points > 0 ? '+' : ''}${result.points}`}
                tone={result.decision === 'correct' ? 'green' : 'cyan'} />;
            })}
          </div>
          <p className="panel-note">{matchView.isOnline ? (text.match.onlineRoundSettled) : (text.match.scriptedOpponentNoAI)}</p>
          <button className="primary-button" onClick={continueMatch}><span className="primary-label">{text.continue}</span><ArrowRight className="primary-arrow" size={18} /></button>
        </GlassPanel>}
        {matchView.phase === 'question' && matchView.question && <>
          <div className="gameplay-hud">
            <div className="arena-timer">
              <div className={`arena-timer-ring${matchRemaining <= 5 ? ' arena-timer-ring--urgent' : ''}`} style={{ '--timer-progress': `${Math.max(0, Math.min(100, matchRemaining / matchView.timeLimit * 100))}%` }} role="timer">
                <span><small>{text.timeRemaining}</small><strong>{Math.ceil(matchRemaining)}<i>{text.secondsShort}</i></strong></span>
              </div>
            </div>
            <div className="combatant-pair">
              {matchView.participants.map((participant) => <GlassPanel key={participant.id} variant="feature" className="combatant-card">
                <span className="combatant-avatar">{participant.type === 'ai' ? <Activity size={18} /> : <UserRound size={18} />}</span>
                <span className="combatant-copy"><small>{matchView.isOnline
                  ? (participant.isSelf ? (text.match.you) : (text.match.opponent))
                  : participant.id === matchView.activeParticipantId
                    ? (text.match.activeTurn)
                    : text.localSession}</small><strong>{participant.displayName}</strong></span>
                <span className="combatant-score"><small>{text.score}</small><strong>{participant.score ?? '—'}</strong></span>
              </GlassPanel>)}
            </div>
          </div>
          <GlassPanel variant="feature" className="question-panel">
            <div className="question-panel-top"><span><span className="live-dot" /> {text.round} <i>{String(matchView.roundIndex + 1).padStart(2, '0')} / {String(matchView.totalRounds).padStart(2, '0')}</i></span></div>
            {matchView.question.imageAsset && <img
              className="question-media"
              src={`/${matchView.question.imageAsset}`}
              alt={matchView.question.prompt}
              loading="eager"
              style={{ display: 'block', width: '100%', maxHeight: 230, objectFit: 'contain', margin: '0 auto 18px', borderRadius: 14 }}
            />}
            <div className="question-copy"><span className="question-kicker"><Sparkles size={13} /> {text.chooseAnswer}</span><h2>{matchView.question.prompt}</h2></div>
            {matchView.question.answerType === 'FREE_TEXT' ? <div className="answer-list online-answer-form">
              <input
                className="text-input"
                type="text"
                maxLength={2000}
                value={onlineAnswerText}
                disabled={matchBusy || matchRemaining <= 0}
                placeholder={text.match.typeAnswer}
                onChange={(event) => setOnlineAnswerText(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter' && onlineAnswerText.trim()) void handleOnlineAnswer(); }}
              />
              <button className="primary-button" disabled={matchBusy || matchRemaining <= 0 || !onlineAnswerText.trim()} onClick={() => void handleOnlineAnswer()}>
                <span className="primary-label">{text.match.submitAnswer}</span>
                <ArrowRight className="primary-arrow" size={18} />
              </button>
            </div> : <div className="answer-list">
              {matchView.question.options.map(({ id, text: optionText }, index) => <button className="answer-button" key={id} disabled={matchBusy || matchRemaining <= 0} onClick={() => void handleMatchOption(id)}>
                <span className="answer-key">{String.fromCharCode(65 + index)}</span><span className="answer-text">{optionText}</span>
              </button>)}
            </div>}
            <p className="panel-note">{matchView.isOnline
              ? (text.match.backendAiJudge)
              : (text.match.localPreviewNotAI)}</p>
          </GlassPanel>
        </>}
      </>}
    </ScreenFrame>}

    {screen === 'results' && run && <ScreenFrame className="results-screen">
      <div className="results-heading">
        <span className="results-medal"><Medal size={25} /></span><span className="eyebrow"><span className="live-dot" /> {text.battleReport} · {run.categoryTitle.toUpperCase()} · {activeMode.toUpperCase()}</span>
        <h1>{text.resultsTitle} <span>{text.resultsAccent}</span></h1>
        <p>{run.correct} / {run.total} {text.correctAnswers.toLowerCase()} · {run.answers.filter((answer) => answer.timedOut).length} {text.timedOut.toLowerCase()}</p>
      </div>
      <GlassPanel variant="feature" className="results-panel" data-view={resultsView}>
        <div className="screen-tabs" role="group" aria-label={text.battleReport}>
          <button type="button" className={resultsView === 'summary' ? 'is-selected' : ''} aria-pressed={resultsView === 'summary'} onClick={() => setResultsView('summary')}>{text.finalScore}</button>
          <button type="button" className={resultsView === 'review' ? 'is-selected' : ''} aria-pressed={resultsView === 'review'} onClick={() => setResultsView('review')}>{text.answerReview}</button>
        </div>
        <div className="results-summary" hidden={resultsView !== 'summary'}>
          <div className="panel-top"><span className="eyebrow"><Trophy size={13} /> {text.finalScore}</span><strong className="final-score">{run.score}</strong></div>
          <div className="results-stats">
            <StatCard icon={Check} label={text.correctAnswers} value={`${run.correct}/${run.total}`} tone="green" />
            <StatCard icon={Target} label={text.accuracy} value={`${run.total ? Math.round(run.correct / run.total * 100) : 0}%`} tone="cyan" />
            <StatCard icon={Zap} label={text.speedBonus} value={`+${run.answers.reduce((sum, answer) => sum + answer.speedBonus, 0)}`} tone="pink" />
            <StatCard icon={Sparkles} label={text.xpEarned} value={`+${Math.max(0, Math.floor(run.score / 5))}`} tone="gold" />
          </div>
          <div className="level-update"><span className="level-emblem"><Sparkles size={17} /></span><span className="level-copy"><strong>{text.level} {profile.level}</strong><small>{profile.xp} / {localThreshold} XP · {text.nextLevel}</small><i className="rank-track"><span style={{ width: `${Math.min(100, profile.xp / localThreshold * 100)}%` }} /></i></span></div>
        </div>
        <div className="answer-review" hidden={resultsView !== 'review'}>
          {run.questions.map((item, index) => {
            const answer = run.answers[index];
            const localizedItem = getQuestionCopy(language, item);
            return <div className={`review-row${answer?.correct ? ' review-correct' : ' review-wrong'}`} key={index}>
              <span>{String(index + 1).padStart(2, '0')}</span><span>{localizedItem.prompt}<small>{answer?.correct ? localizedItem.options[answer.answerIndex] : `${answer?.timedOut ? text.timedOut : text.incorrect} · ${localizedItem.options[item.answer]}`}</small></span>
              <strong>{answer?.points > 0 ? `+${answer.points}` : answer?.points ?? 0}</strong>
            </div>;
          })}
        </div>
        <p className="saved-note"><Check size={13} /> {storageFailed ? text.saveNotice : text.saved}</p>
      </GlassPanel>
      <div className="results-actions">
        <button className="primary-button" onClick={() => { const again=run.categoryId==='quick-battle-preview'?quickBattlePreviewCategory:categoryById(run.categoryId);if(again)beginChallenge(again,run.mode,run.modeIndex); }}>
          <span className="play-mark"><RotateCcw size={16} /></span><span className="primary-label">{text.replay}</span><ArrowRight className="primary-arrow" size={18} />
        </button>
        <button className="secondary-action" onClick={() => navigate('home')}>{text.homeLabel}</button>
      </div>
    </ScreenFrame>}

    {screen === 'match-results' && matchView && <ScreenFrame className="results-screen">
      <div className="results-heading">
        <span className="results-medal"><Trophy size={25} /></span>
        <span className="eyebrow">{matchView.mode} · {matchView.categoryTitle ?? categoryById(matchView.categoryId)?.title ?? ''} · {matchView.isOnline ? (text.match.serverResult) : (text.match.localResult)}</span>
        <h1>{matchView.winnerId === 'human-1'
          ? (text.match.youWin)
          : matchView.winnerId === 'human-2'
            ? (matchView.isOnline
              ? (text.match.opponentWins)
              : (text.match.playerTwoWins))
            : matchView.winnerId === 'scripted-opponent'
              ? (matchView.isOnline
                ? (text.match.nexiraAiWins)
                : (text.match.scriptedOpponentWins))
              : (text.match.draw)}</h1>
      </div>
      <GlassPanel variant="feature" className="results-panel">
        <div className="results-stats">
          {matchView.participants.map((participant) => <StatCard key={participant.id} icon={participant.type === 'ai' ? Activity : UserRound}
            label={participant.displayName} value={participant.score} tone={participant.id === matchView.winnerId ? 'green' : 'cyan'} />)}
        </div>
        <p className="panel-note">{matchView.isOnline
          ? text.match.authoritativeResult
          : text.match.localResultNotSaved}</p>
      </GlassPanel>
      <div className="results-actions">
        <button className="primary-button" onClick={() => {
          const selectedCategory = run?.category ?? CATEGORY_CATALOG.find((item) => item.id === (matchView.categoryId ?? run?.categoryId)) ?? categoryById(matchView.categoryId ?? run?.categoryId) ?? null;
          if (selectedCategory) void beginMatch(selectedCategory, matchView.mode);
        }}><span className="play-mark"><RotateCcw size={16} /></span><span className="primary-label">{text.replay}</span><ArrowRight className="primary-arrow" size={18} /></button>
        <button className="secondary-action" onClick={() => leaveMatch('home')}>{text.homeLabel}</button>
      </div>
    </ScreenFrame>}

    {screen === 'profile' && <ScreenFrame className="info-screen profile-screen">
      <div className="profile-screen-actions">
        <button className="back-link" onClick={() => navigate('home')}><ArrowLeft size={15} /> {text.homeLabel}</button>
        <button className="secondary-action" onClick={() => navigate('friends')}><Users size={15} /> {text.social.friends.title}</button>
      </div>
      <ScreenHeading eyebrow={text.operatorDossierEyebrow} title={text.profileTitle} accent={text.profileAccent} />
      <GlassPanel className="profile-panel" data-view={profileView}>
        <div className="profile-identity"><span className="operator-mark"><UserRound size={25} /></span><span><strong>{playerName}</strong><small>{text.level} {displayLevel} · {text.totalXp} {BigInt(displayTotalXp).toLocaleString(localeConfig.intlLocale)}</small></span></div>
        <div className="panel-note" role="status" data-session-state={sessionState.status}>
          {text.profile.sessionStatus[sessionState.status] ?? text.profile.sessionStatus.unknown}
        </div>
        {['offline', 'error'].includes(sessionState.status) && <button type="button" className="secondary-action" onClick={() => { void appSessionLifecycle.retry(); }}>
          {text.profile.retryConnection}
        </button>}
        <AccountSessionPanel lifecycle={appSessionLifecycle} sessionState={sessionState} language={language} resetToken={passwordResetToken} onResetTokenConsumed={() => setPasswordResetToken(null)} />
        <div className="screen-tabs" role="group" aria-label={text.profile}>
          <button type="button" className={profileView === 'progress' ? 'is-selected' : ''} aria-pressed={profileView === 'progress'} onClick={() => setProfileView('progress')}>{text.progress}</button>
          <button type="button" className={profileView === 'honors' ? 'is-selected' : ''} aria-pressed={profileView === 'honors'} onClick={() => setProfileView('honors')}>{text.battleHonors}</button>
          <button type="button" className={profileView === 'stats' ? 'is-selected' : ''} aria-pressed={profileView === 'stats'} onClick={() => setProfileView('stats')}>{text.stats}</button>
        </div>
        <div className="profile-view" hidden={profileView !== 'progress'}>
        <span className="profile-rank-chip"><Medal size={14} /> {text.arenaLevel} {String(displayLevel).padStart(2, '0')}</span>
        <label className="field-label" htmlFor="player-name">{text.displayName}</label>
        <input id="player-name" className="text-input" maxLength={40} value={playerName} onChange={(event) => updateProfile((saved) => ({ ...saved, playerName: event.target.value }))} onBlur={(event) => {
          const displayName = event.target.value.trim();
          if (displayName && displayName !== sessionState.profile?.profile?.displayName) {
            void appSessionLifecycle.updateProfile({ displayName }).catch(() => {});
          }
        }} />
        <div className="profile-progress">
          <div><span>{text.progress}</span><strong>{displayXp}<i> / {threshold} XP</i></strong></div>
          <span className="rank-track"><span style={{ width: `${displayProgressPercent}%` }} /></span>
          <small>{text.level} {displayLevel} · {Math.max(0, threshold - displayXp)} XP {text.nextLevel.toLowerCase()}</small>
        </div>
        <div className="profile-metrics">
          <div><strong>{profile.battles}</strong><span>{text.battles}</span></div>
          <div><strong>{profile.bestScore}</strong><span>{text.best}</span></div>
          <div><strong>{accuracy}%</strong><span>{text.accuracy}</span></div>
        </div>
        {sessionState.profile?.statistics && <div className="profile-server-record" aria-live="polite">
          <strong>{text.profile.officialRecord}</strong>
          <span>{text.profile.matchesPlayed}: {sessionState.profile.statistics.matchesPlayed}</span>
          <span>{text.profile.wins}: {sessionState.profile.statistics.wins}</span>
          <span>{text.profile.losses}: {sessionState.profile.statistics.losses}</span>
          <span>{text.profile.draws}: {sessionState.profile.statistics.draws}</span>
        </div>}
        </div>
        <div className="profile-view" hidden={profileView !== 'honors'}>
        <h2 className="subsection-title"><Medal size={15} /> {text.battleHonors}</h2>
        <div className="achievement-grid">
          {[
            { title: text.achievementFirst, detail: text.achievementFirstDetail, earned: profile.battles >= 1, icon: Zap },
            { title: text.achievementVeteran, detail: text.achievementVeteranDetail, earned: profile.battles >= 5, icon: Medal },
            { title: text.achievementSharp, detail: text.achievementSharpDetail, earned: profile.totalAnswers > 0 && accuracy >= 80, icon: Target },
            { title: text.achievementAscendant, detail: text.achievementAscendantDetail, earned: displayLevel >= 5, icon: Sparkles },
          ].map(({ title, detail, earned, icon: Icon }) => <div className={`achievement-card${earned ? ' achievement-card--earned' : ''}`} key={title}>
            <span><Icon size={16} /></span><strong>{title}</strong><small>{detail}</small><i>{earned ? text.unlocked : text.locked}</i>
          </div>)}
        </div>
        </div>
        <div className="profile-view" hidden={profileView !== 'stats'}>
        <h2 className="subsection-title"><BarChart3 size={15} /> {text.stats}</h2>
        <div className="category-stat-list">
          {CATEGORY_CATALOG.filter((item) => profile.categoryStats[item.id]?.battles).map((item) => {
            const stats = profile.categoryStats[item.id];
            return <div className="category-stat-row" key={item.id}><span>{getCategoryTitle(language,item.id,item.id)}</span><span>{stats.battles} {text.battles.toLowerCase()}</span><strong>{stats.bestScore}</strong></div>;
          })}
          {!profile.battles && <p className="empty-state">{text.noRuns}</p>}
        </div>
        </div>
        <p className="panel-note"><Activity size={13} /> {text.saved}</p>
      </GlassPanel>
    </ScreenFrame>}

    {screen === 'rankings' && <ScreenFrame className="info-screen ranking-screen">
      <GlassPanel className="ranking-panel">
        <div className="ranking-mode-tabs" role="tablist" aria-label={text.rankingsTitle}>
          {rankingModeTabs.map((mode, index) => (
            <button
              key={mode.id}
              id={`ranking-tab-${mode.id}`}
              type="button"
              role="tab"
              aria-selected={rankingMode === mode.id}
              aria-controls="ranking-panel-content"
              tabIndex={rankingMode === mode.id ? 0 : -1}
              className={`ranking-mode-tab${rankingMode === mode.id ? ' is-active' : ''}`}
              onClick={() => setRankingMode(mode.id)}
              onKeyDown={(event) => {
                const isRtl = localeConfig.direction === 'rtl';
                let nextIndex = index;
                if (event.key === 'Home') nextIndex = 0;
                else if (event.key === 'End') nextIndex = rankingModeTabs.length - 1;
                else if (event.key === 'ArrowRight') nextIndex = (index + (isRtl ? -1 : 1) + rankingModeTabs.length) % rankingModeTabs.length;
                else if (event.key === 'ArrowLeft') nextIndex = (index + (isRtl ? 1 : -1) + rankingModeTabs.length) % rankingModeTabs.length;
                else return;
                event.preventDefault();
                const nextMode = rankingModeTabs[nextIndex].id;
                setRankingMode(nextMode);
                document.getElementById(`ranking-tab-${nextMode}`)?.focus();
              }}
            >
              {mode.label}
            </button>
          ))}
        </div>
        <div id="ranking-panel-content" role="tabpanel" aria-labelledby={`ranking-tab-${rankingMode}`}>
          <div className="podium-grid">
            {podiumEntries.map(({ position, entry }) => (
              <div
                className={`podium-card podium-card--${position}${entry && currentUserEntry && (entry.userId === currentUserEntry.userId || position === currentUserEntry.position) ? ' podium-card--you' : ''}`}
                key={position}
              >
                <Trophy className="podium-cup" size={position === 1 ? 48 : 40} aria-hidden="true" />
                <span className="podium-rank">#{position}</span>
                <strong>{entry ? (entry.displayName || entry.username) : '—'}</strong>
                {entry && <>
                  <small>{text.levelAbbr} {entry.level ?? '—'}</small>
                  <b>{entry.rankingPoints ?? '—'}<i> {text.ranking.pointsAbbr}</i></b>
                </>}
              </div>
            ))}
          </div>
          {rankingLoadingByMode[rankingMode] && <p className="panel-note" role="status">{text.ranking.loading}</p>}
          {rankingErrorsByMode[rankingMode] && (
            <div className="panel-note" role="alert">
              {text.ranking.loadError}
              <button type="button" className="text-action" onClick={() => void refreshModeRanking(rankingMode)}>{text.ranking.retry}</button>
            </div>
          )}
          {!activeRanking && !rankingLoadingByMode[rankingMode] && !rankingErrorsByMode[rankingMode] && (
            <p className="empty-state">{text.ranking.connectAccount}</p>
          )}
          {activeRanking?.eligible === false && <p className="panel-note">{text.ranking.guestEligibility}</p>}
          {activeRanking?.eligible !== false && activeRanking && (
            <div className="leader-table-wrap">
              <table className="leader-table">
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    <th scope="col">{text.displayName}</th>
                    <th scope="col">{text.levelAbbr}</th>
                    <th scope="col">{text.ranking.wins}</th>
                    <th scope="col">{text.ranking.pointsAbbr}</th>
                  </tr>
                </thead>
                <tbody>
                  {tableEntries.map((entry) => (
                    <tr className={entry.isCurrentUser ? 'leader-table-row--you' : ''} key={entry.userId}>
                      <td>{entry.position}</td>
                      <td>
                        {entry.isCurrentUser
                          ? <>{entry.displayName || entry.username || playerName} <span className="ranking-you-label">{text.match.you}</span></>
                          : entry.displayName || entry.username}
                      </td>
                      <td>{entry.level ?? '—'}</td>
                      <td>{entry.wins ?? '—'}</td>
                      <td>{entry.rankingPoints ?? '—'}</td>
                    </tr>
                  ))}
                  {!tableEntries.length && <tr><td colSpan="5" className="ranking-table-empty">{text.ranking.noResults}</td></tr>}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <p className="panel-note"><Globe2 size={13} /> {text.ranking.pointsPolicy}</p>
      </GlassPanel>
    </ScreenFrame>}

    {screen === 'store' && <ScreenFrame className="info-screen store-screen">
      <button className="back-link" onClick={() => navigate('home')}><ArrowLeft size={15} /> {text.homeLabel}</button>
      <ScreenHeading
        eyebrow={text.store.eyebrow}
        title={text.store.title}
        accent="NEXIRA"
        description={text.store.description}
      />
      <section className="store-hero">
        <div className="store-hero-copy">
          <span className="store-kicker"><Sparkles size={14} /> {text.store.collection}</span>
          <h2>{text.store.heroTitle}</h2>
          <p>{text.store.heroDescription}</p>
          <span className="store-preview-pill">{text.store.catalogPreview}</span>
        </div>
        <div className="store-hero-art" aria-hidden="true">
          <div className="store-hero-orbit store-hero-orbit--one" />
          <div className="store-hero-orbit store-hero-orbit--two" />
          <div className="store-hero-core"><Sparkles size={34} /></div>
        </div>
      </section>

      <div className="store-toolbar">
        <div className="store-tabs" role="tablist" aria-label={text.store.categories}>
          {STORE_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={storeTab === tab.id}
              className={`store-tab${storeTab === tab.id ? ' is-active' : ''}`}
              onClick={() => setStoreTab(tab.id)}
            >{text.store.tabs[tab.id]}</button>
          ))}
        </div>
        <span className="store-payment-state">{text.store.paymentsOff}</span>
      </div>

      {storeTab === 'inventory' ? (
        <section className="store-inventory-empty">
          <span className="store-empty-mark"><ShoppingCart size={25} /></span>
          <h2>{text.store.emptyTitle}</h2>
          <p>{text.store.emptyDescription}</p>
          <button type="button" className="store-secondary-action" onClick={() => setStoreTab('featured')}>
            {text.store.explore}
          </button>
        </section>
      ) : (
        <div className="store-grid">
          {storeVisibleItems.map((item) => {
            const ItemIcon = item.Icon;
            const itemCopy = text.store.items[item.id];
            return (
              <article className="store-item-card" key={item.id}>
                <div className={`store-item-art store-item-art--${item.tone}`}>
                  <span className="store-art-grid" />
                  <ItemIcon size={29} strokeWidth={1.7} />
                  <span className="store-art-orbit" />
                </div>
                <div className="store-item-meta">
                  <span>{itemCopy.type}</span>
                  <b>{text.store.preview}</b>
                </div>
                <h3>{itemCopy.title}</h3>
                <p>{itemCopy.description}</p>
                <button type="button" className="store-preview-action" onClick={() => setStorePreviewId(item.id)}>
                  {text.store.viewStyle} <ChevronRight size={15} />
                </button>
              </article>
            );
          })}
        </div>
      )}

      <p className="store-fairness-note"><Check size={14} />
        {text.store.fairness}
      </p>

      {storePreviewItem && <div className="store-modal-backdrop">
        <section className="store-preview-modal" role="dialog" aria-modal="true" aria-labelledby="store-preview-title">
          <button type="button" className="store-modal-close" onClick={() => setStorePreviewId(null)}>
            {text.store.close}
          </button>
          <div className={`store-modal-art store-item-art--${storePreviewItem.tone}`}>
            <StorePreviewIcon size={38} strokeWidth={1.6} />
          </div>
          <span className="store-kicker">{text.store.cosmeticPreview}</span>
          <h2 id="store-preview-title">{storePreviewCopy.title}</h2>
          <p>{storePreviewCopy.description}</p>
          <div className="store-modal-notice">
            {text.store.modalNotice}
          </div>
        </section>
      </div>}
    </ScreenFrame>}

    {screen === 'settings' && <SettingsScreen
      language={language}
      onRegisterSystemBack={registerSettingsSystemBack}
      localeName={localeConfig.nativeName}
      reducedMotion={profile.settings.reducedMotion}
      soundEffectsEnabled={profile.settings.sound}
      saved={!storageFailed}
      onBack={() => navigate('home')}
      onLanguage={handleLanguageChange}
      onToggleReducedMotion={() => updateProfile((saved) => ({ ...saved, settings: { ...saved.settings, reducedMotion: !saved.settings.reducedMotion } }))}
      onToggleSoundEffects={() => updateProfile((saved) => ({ ...saved, settings: { ...saved.settings, sound: !saved.settings.sound } }))}
      onReset={() => updateProfile((saved) => ({ ...saved, settings: { language: 'en', reducedMotion: false, sound: false } }))}
      supportEmail={import.meta.env.VITE_SUPPORT_EMAIL ?? ''}
      privacyPolicyUrl={import.meta.env.VITE_PRIVACY_POLICY_URL ?? ''}
      termsUrl={import.meta.env.VITE_TERMS_URL ?? ''}
    />}

    {screen === 'language' && <ScreenFrame className="info-screen">
      <button className="back-link" onClick={() => navigate('settings')}><ArrowLeft size={15} /> {text.settings}</button>
      <ScreenHeading eyebrow={text.languageEyebrow} title={text.languageTitle} accent={text.languageAccent} description={text.languageDescription} />
      <GlassPanel className="language-options">
        <label className="language-selector-label">{text.language}</label>
        <div className="language-picker">
          <button
            type="button"
            className="language-picker-trigger"
            aria-haspopup="listbox"
            aria-expanded={languagePickerOpen}
            aria-label={text.language}
            disabled={languageChanging}
            onClick={() => setLanguagePickerOpen((open) => !open)}
          >
            <span>{isInitialLanguageSelection
              ? text.language
              : (() => { const selected = getLocaleConfig(language); return `${selected.nativeName} · ${selected.englishName}`; })()}</span>
            <ChevronRight className={languagePickerOpen ? 'language-picker-chevron is-open' : 'language-picker-chevron'} size={17} />
          </button>
          {languagePickerOpen && <div className="language-picker-list" role="listbox" aria-label={text.language}>
            {getSupportedLocales().map((locale) => (
              <button
                key={locale.code}
                type="button"
                role="option"
                aria-selected={locale.code === language && !isInitialLanguageSelection}
                className={`language-picker-option${locale.code === language && !isInitialLanguageSelection ? ' is-selected' : ''}`}
                disabled={languageChanging}
                onClick={() => {
                  setLanguagePickerOpen(false);
                  void handleLanguageChange(locale.code);
                }}
              >
                <span>{locale.nativeName}</span>
                <small>{locale.englishName}</small>
                {locale.code === language && !isInitialLanguageSelection && <Check size={16} />}
              </button>
            ))}
          </div>}
        </div>
      </GlassPanel>
    </ScreenFrame>}

    {screen !== 'splash' && screen !== 'game' && screen !== 'match-game' && screen !== 'matchmaking' && screen !== 'quick-battle' && <nav className="bottom-nav" aria-label={text.mainNavigation}>
      <img className="bottom-nav-art" src="/navigation-bar-design.png" alt="" aria-hidden="true" draggable="false" />
      {[
        ['settings', text.navSettings, Settings],
        ['rankings', text.navRanks, Trophy],
        ['home', text.navHome, House],
        ['store', text.navStore, Store],
        ['profile', text.navProfile, UserRound],
      ].map(([destination, label, Icon]) => <button key={destination} className={`nav-item nav-item--${destination}${screen === destination ? ' nav-item--active' : ''}`} onClick={() => navigate(destination)}>
        <span className="nav-icon-frame"><Icon className="nav-icon" size={21} strokeWidth={1.9} /></span><span className="nav-label">{label}</span>
      </button>)}
    </nav>}
    {(screen === 'home' || screen === 'game' || screen === 'match-game') && showExitConfirm && <div className="overlay overlay--center" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowExitConfirm(false); }}>
      <section className="confirm-panel glass-panel" role="dialog" aria-modal="true" aria-labelledby="exit-confirm-title">
        <span className="confirm-icon"><Activity size={22} /></span>
        <h2 id="exit-confirm-title">{screen === 'home'
          ? (text.exitConfirmation.appTitle ?? 'Exit NEXIRA?')
          : screen === 'match-game' ? text.exitConfirmation.matchTitle : text.exitConfirmation.challengeTitle}</h2>
        <p>{screen === 'home'
          ? (text.exitConfirmation.appDescription ?? 'Are you sure you want to exit the game?')
          : text.exitConfirmation.description}</p>
        <div className="confirm-actions">
          <button className="stay-button" onClick={() => setShowExitConfirm(false)}>{text.exitConfirmation.stay}</button>
          <button className="leave-button" onClick={() => {
            if (screen === 'home') {
              setShowExitConfirm(false);
              void CapacitorApp.exitApp().catch((error) => console.error('Unable to exit the app.', error));
            } else if (screen === 'match-game') {
              leaveMatch();
            } else {
              setShowExitConfirm(false);
              runRef.current = null;
              setRun(null);
              navigate('categories');
            }
          }}>{text.exitConfirmation.leave}</button>
        </div>
      </section>
    </div>}
    {storageFailed && <div className="storage-warning" role="status">{text.saveNotice}</div>}
  </div>;
}
