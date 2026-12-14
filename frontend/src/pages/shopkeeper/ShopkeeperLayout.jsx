import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { getLocalizedText } from '../../i18n/localizedContent.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { fetchShopOrders, subscribeToOrdersRealtime } from '../../services/orderService.js';
import LanguageSwitcher from '../../components/common/LanguageSwitcher.jsx';
import ThemeSwitcher from '../../components/common/ThemeSwitcher.jsx';
import BackButton from '../../components/common/BackButton.jsx';
import { isNewVerifiedPaidOrderEvent } from '../../lib/orderTracking.js';
import { formatOrderToken } from '../../lib/orderToken.js';
import { buildOrderAnnouncement, createAnnouncementQueue, readUnacceptedReminderPreference } from '../../lib/shopkeeperAlerts.js';

async function playNewOrderChime(audioContextRef, frequency = 880) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) throw new Error('Audio is unavailable.');
  if (!audioContextRef.current || audioContextRef.current.state === 'closed') {
    audioContextRef.current = new AudioCtx();
  }
  const ctx = audioContextRef.current;
  if (ctx.state !== 'running') await ctx.resume();
  if (ctx.state !== 'running') throw new Error('Audio playback is blocked.');

  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  oscillator.type = 'sine';
  oscillator.frequency.setValueAtTime(frequency, ctx.currentTime);
  gain.gain.setValueAtTime(0.08, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
  oscillator.connect(gain);
  gain.connect(ctx.destination);
  oscillator.start();
  oscillator.stop(ctx.currentTime + 0.3);
}

export default function ShopkeeperLayout() {
  const { t, i18n } = useTranslation(['shopkeeper', 'orders', 'common']);
  const { staffAssignments, profile, preferences, setAlertPreferences } = useAuth();
  const location = useLocation();
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [realtimeStatus, setRealtimeStatus] = useState('CONNECTING');
  const [orders, setOrders] = useState([]);
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [ordersError, setOrdersError] = useState('');
  const [selectedShopId, setSelectedShopId] = useState('');
  const seenOrderIdsRef = useRef(new Set());
  const audioContextRef = useRef(null);
  const alertHandlersRef = useRef({});
  const speechQueueRef = useRef(null);
  const lastAudiblePreferencesRef = useRef(null);
  const alertPreferencesRef = useRef({});
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [alertMessage, setAlertMessage] = useState('');
  const [incomingOrderNotice, setIncomingOrderNotice] = useState(null);
  const initialOrdersLoadedRef = useRef(false);
  const ordersShopIdRef = useRef(null);
  const ordersRequestRef = useRef(0);
  const pendingRealtimeOrderIdsRef = useRef(new Set());
  const ordersRef = useRef(orders);
  const reminderTimersRef = useRef(new Map());
  const [remindersEnabled, setRemindersEnabled] = useState(false);
  const soundEnabled = Boolean(preferences?.sound_enabled);
  const voiceEnabled = Boolean(preferences?.voice_enabled);
  alertPreferencesRef.current = { soundEnabled, voiceEnabled, audioUnlocked };

  useEffect(() => {
    if (soundEnabled || voiceEnabled) {
      lastAudiblePreferencesRef.current = { soundEnabled, voiceEnabled };
    }
  }, [soundEnabled, voiceEnabled]);

  useEffect(() => { ordersRef.current = orders; }, [orders]);

  useEffect(() => {
    setRemindersEnabled(readUnacceptedReminderPreference(profile?.id));
    const handlePreferenceChange = (event) => {
      if (event.detail?.profileId === profile?.id) setRemindersEnabled(Boolean(event.detail.enabled));
    };
    window.addEventListener('smriti:shopkeeper-reminder-change', handlePreferenceChange);
    return () => window.removeEventListener('smriti:shopkeeper-reminder-change', handlePreferenceChange);
  }, [profile?.id]);

  if (!speechQueueRef.current) {
    speechQueueRef.current = createAnnouncementQueue({
      speak: (task, finish) => {
        if (!('speechSynthesis' in window) || typeof window.SpeechSynthesisUtterance !== 'function') {
          throw new Error('Speech announcements are unavailable in this browser.');
        }
        const requestedLanguage = task.locale === 'hi-IN' ? 'hi' : 'en';
        const voices = window.speechSynthesis.getVoices();
        const voice = voices.find((candidate) => candidate.lang?.toLowerCase().startsWith(requestedLanguage));
        if (voices.length > 0 && requestedLanguage === 'hi' && !voice) {
          throw new Error('A Hindi voice is unavailable on this device.');
        }
        const utterance = new window.SpeechSynthesisUtterance(task.text);
        utterance.lang = task.locale;
        if (voice) utterance.voice = voice;
        utterance.onend = () => finish();
        utterance.onerror = (event) => finish(new Error(event.error || 'Speech could not be played.'));
        window.speechSynthesis.speak(utterance);
      },
      onError: (task, error) => alertHandlersRef.current.onSpeechError?.(task, error)
    });
  }

  const authorizedAssignments = useMemo(() => staffAssignments.filter((s) => s.is_authorized), [staffAssignments]);
  const activeAssignment = authorizedAssignments.find((s) => s.shop_id === selectedShopId) || authorizedAssignments[0];
  const shopId = activeAssignment?.shop_id;

  const cancelSpeech = useCallback(() => {
    speechQueueRef.current?.clear();
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  }, []);

  const speakOrder = useCallback((order, replay = false) => {
    const announcement = buildOrderAnnouncement(order, i18n.language === 'hi' ? 'hi' : 'en');
    if (!announcement || !order?.id) return false;
    const queued = replay
      ? speechQueueRef.current?.replay(order.id, announcement, i18n.language === 'hi' ? 'hi-IN' : 'en-IN')
      : speechQueueRef.current?.enqueue(order.id, announcement, i18n.language === 'hi' ? 'hi-IN' : 'en-IN');
    return Boolean(queued);
  }, [i18n.language]);

  const notifyNewOrder = useCallback(async (incoming) => {
    if (!isNewVerifiedPaidOrderEvent(incoming, shopId)) return;
    if (seenOrderIdsRef.current.has(incoming.id)) return;
    seenOrderIdsRef.current.add(incoming.id);
    if (seenOrderIdsRef.current.size > 500) {
      const oldestId = seenOrderIdsRef.current.values().next().value;
      seenOrderIdsRef.current.delete(oldestId);
    }
    setIncomingOrderNotice({ token: formatOrderToken(incoming) });
    if (remindersEnabled && !reminderTimersRef.current.has(incoming.id)) {
      const timerId = window.setTimeout(() => {
        reminderTimersRef.current.delete(incoming.id);
        const stillNew = ordersRef.current.find((order) => order.id === incoming.id);
        if (!stillNew || !isNewVerifiedPaidOrderEvent(stillNew, shopId)) return;
        setIncomingOrderNotice({ token: formatOrderToken(stillNew), reminder: true });
        const mode = alertPreferencesRef.current;
        if (mode.voiceEnabled) speakOrder(stillNew, true);
        else if (mode.soundEnabled && mode.audioUnlocked) playNewOrderChime(audioContextRef).catch(() => {});
      }, 5 * 60_000);
      reminderTimersRef.current.set(incoming.id, timerId);
    }
    if (!soundEnabled && !voiceEnabled) return;
    if (!audioUnlocked && soundEnabled) {
      setAlertMessage('shopkeeper:actions.audioBlocked');
    }
    if (voiceEnabled) {
      if (!speakOrder(incoming)) setAlertMessage('shopkeeper:actions.voiceUnavailable');
    }
    if (soundEnabled && audioUnlocked) {
      try {
        await playNewOrderChime(audioContextRef);
      } catch {
        setAudioUnlocked(false);
        setAlertMessage('shopkeeper:actions.audioBlocked');
      }
    }
  }, [audioUnlocked, remindersEnabled, shopId, soundEnabled, speakOrder, voiceEnabled]);

  function announceQr(text, success) {
    const frequency = success ? 1046 : 440;
    if (voiceEnabled) {
      speechQueueRef.current?.replay(`qr:${frequency}:${text}`, text, i18n.language === 'hi' ? 'hi-IN' : 'en-IN');
    } else if (soundEnabled && audioUnlocked) {
      void playNewOrderChime(audioContextRef, frequency).catch(() => {});
    }
  }

  alertHandlersRef.current.onSpeechError = (task, error) => {
    const frequency = task.id.startsWith('qr:440:') ? 440 : task.id.startsWith('qr:1046:') ? 1046 : 880;
    if (soundEnabled && audioUnlocked) {
      playNewOrderChime(audioContextRef, frequency).catch(() => setAudioUnlocked(false));
    }
    setAlertMessage(error?.message?.toLowerCase().includes('hindi')
      ? 'shopkeeper:actions.hindiVoiceUnavailable'
      : 'shopkeeper:actions.voiceUnavailable');
  };

  const loadOrders = useCallback(async ({ alertMissedEvents = false, alertOrderIds = [] } = {}) => {
    const requestNumber = ++ordersRequestRef.current;
    if (!shopId) {
      ordersShopIdRef.current = null;
      setOrders([]);
      setLoadingOrders(false);
      return { data: [], error: null };
    }
    if (ordersShopIdRef.current !== shopId) {
      ordersShopIdRef.current = shopId;
      setOrders([]);
      setLoadingOrders(true);
    }
    let result;
    try {
      result = await fetchShopOrders(shopId);
    } catch (error) {
      result = { data: null, error };
    }
    const { data, error } = result || {};
    if (requestNumber !== ordersRequestRef.current) return { data: null, error: null, stale: true };
    if (error) {
      setOrdersError(t('shopkeeper:dashboard.ordersLoadError'));
      setLoadingOrders(false);
      return { data: null, error };
    }
    setOrdersError('');
    const list = data || [];
    const paidNewOrders = list.filter((order) => isNewVerifiedPaidOrderEvent(order, shopId));
    const stillNewIds = new Set(paidNewOrders.map((order) => order.id));
    for (const [orderId, timerId] of reminderTimersRef.current) {
      if (!stillNewIds.has(orderId)) {
        window.clearTimeout(timerId);
        reminderTimersRef.current.delete(orderId);
      }
    }
    const newRealtimeIds = new Set(alertOrderIds);
    if (!initialOrdersLoadedRef.current) {
      for (const order of paidNewOrders) {
        if (!newRealtimeIds.has(order.id)) seenOrderIdsRef.current.add(order.id);
      }
      initialOrdersLoadedRef.current = true;
    }
    for (const order of paidNewOrders) {
      if (newRealtimeIds.has(order.id) || alertMissedEvents) await notifyNewOrder(order);
      pendingRealtimeOrderIdsRef.current.delete(order.id);
    }
    setOrders(list);
    setLoadingOrders(false);
    return { data: list, error: null };
  }, [notifyNewOrder, shopId, t]);

  const handleOrderEvent = useCallback((payload) => {
    const order = payload?.new;
    if (isNewVerifiedPaidOrderEvent(order, shopId)) pendingRealtimeOrderIdsRef.current.add(order.id);
    return loadOrders({ alertOrderIds: [...pendingRealtimeOrderIdsRef.current] });
  }, [loadOrders, shopId]);

  const enableAlerts = useCallback(async () => {
    setAlertMessage('');
    const mode = lastAudiblePreferencesRef.current || { soundEnabled: true, voiceEnabled: false };
    // Construct/resume Web Audio synchronously from the button gesture so autoplay
    // policies can grant playback before any network preference write is awaited.
    const playbackPromise = mode.soundEnabled ? playNewOrderChime(audioContextRef) : Promise.resolve();
    const preferencePromise = setAlertPreferences(mode);
    if (mode.voiceEnabled && 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance === 'function') {
      const utterance = new window.SpeechSynthesisUtterance(t('shopkeeper:alerts.enabledTest'));
      utterance.lang = i18n.language === 'hi' ? 'hi-IN' : 'en-IN';
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
    }
    const [playback, preference] = await Promise.allSettled([playbackPromise, preferencePromise]);
    const preferenceError = preference.status === 'rejected' || preference.value?.error;
    if (playback.status === 'fulfilled') {
      setAudioUnlocked(true);
      if (preferenceError) setAlertMessage('shopkeeper:actions.preferenceSaveError');
      return;
    }
    setAudioUnlocked(false);
    setAlertMessage(preferenceError
      ? 'shopkeeper:actions.preferenceSaveError'
      : 'shopkeeper:actions.audioBlocked');
  }, [i18n.language, setAlertPreferences, t]);

  const muteAlerts = useCallback(async () => {
    lastAudiblePreferencesRef.current = { soundEnabled, voiceEnabled };
    cancelSpeech();
    const { error } = await setAlertPreferences({ soundEnabled: false, voiceEnabled: false });
    setAlertMessage(error ? 'shopkeeper:actions.preferenceSaveError' : '');
  }, [cancelSpeech, setAlertPreferences, soundEnabled, voiceEnabled]);

  const toggleSoundAlerts = useCallback(() => {
    if ((soundEnabled || voiceEnabled) && audioUnlocked) return muteAlerts();
    return enableAlerts();
  }, [audioUnlocked, enableAlerts, muteAlerts, soundEnabled, voiceEnabled]);

  const playPickupSuccess = useCallback(async () => {
    if (!soundEnabled || !audioUnlocked) return;
    try {
      await playNewOrderChime(audioContextRef, 1046);
    } catch {
      setAudioUnlocked(false);
      setAlertMessage('shopkeeper:actions.audioBlocked');
    }
  }, [audioUnlocked, soundEnabled]);

  const playPickupFailure = useCallback(async () => {
    if (!soundEnabled || !audioUnlocked) return;
    try {
      await playNewOrderChime(audioContextRef, 440);
    } catch {
      setAudioUnlocked(false);
      setAlertMessage('shopkeeper:actions.audioBlocked');
    }
  }, [audioUnlocked, soundEnabled]);

  const testAlertSound = useCallback(async () => {
    setAlertMessage('');
    cancelSpeech();
    if (voiceEnabled) {
      const testText = t('shopkeeper:alerts.testMessage');
      if ('speechSynthesis' in window && typeof window.SpeechSynthesisUtterance === 'function') {
        try {
          window.speechSynthesis.cancel();
          const utterance = new window.SpeechSynthesisUtterance(testText);
          utterance.lang = i18n.language === 'hi' ? 'hi-IN' : 'en-IN';
          utterance.onerror = () => setAlertMessage('shopkeeper:actions.voiceUnavailable');
          window.speechSynthesis.speak(utterance);
          setAudioUnlocked(true);
          if (soundEnabled) await playNewOrderChime(audioContextRef);
          return;
        } catch {
          setAlertMessage('shopkeeper:actions.voiceUnavailable');
        }
      } else {
        setAlertMessage('shopkeeper:actions.voiceUnavailable');
      }
    }
    try {
      await playNewOrderChime(audioContextRef);
      setAudioUnlocked(true);
    } catch {
      setAudioUnlocked(false);
      setAlertMessage('shopkeeper:actions.audioBlocked');
    }
  }, [cancelSpeech, i18n.language, soundEnabled, t, voiceEnabled]);

  useEffect(() => {
    const reminderTimers = reminderTimersRef.current;
    return () => {
      const context = audioContextRef.current;
      audioContextRef.current = null;
      speechQueueRef.current?.stop();
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      for (const timerId of reminderTimers.values()) window.clearTimeout(timerId);
      reminderTimers.clear();
      if (context && context.state !== 'closed') context.close().catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (!authorizedAssignments.some((s) => s.shop_id === selectedShopId)) {
      setSelectedShopId(authorizedAssignments[0]?.shop_id || '');
    }
  }, [authorizedAssignments, selectedShopId]);

  useEffect(() => {
    seenOrderIdsRef.current.clear();
    initialOrdersLoadedRef.current = false;
    cancelSpeech();
    for (const timerId of reminderTimersRef.current.values()) window.clearTimeout(timerId);
    reminderTimersRef.current.clear();
  }, [cancelSpeech, shopId]);

  useEffect(() => {
    loadOrders();
    if (!shopId) return undefined;
    return subscribeToOrdersRealtime({
      channelName: `shop-orders-${shopId}`,
      filter: `shop_id=eq.${shopId}`,
      onOrderEvent: handleOrderEvent,
      onStatusChange: setRealtimeStatus,
      onReconnectResync: () => loadOrders({ alertMissedEvents: true })
    });
  }, [handleOrderEvent, loadOrders, shopId]);

  useEffect(() => {
    const goOnline = () => setIsOnline(true);
    const goOffline = () => setIsOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  const connectionHealthy = isOnline && realtimeStatus === 'SUBSCRIBED';
  useEffect(() => {
    if (!isOnline || !shopId || connectionHealthy) return undefined;
    const refresh = () => void loadOrders({ alertMissedEvents: true });
    refresh();
    const interval = window.setInterval(refresh, 15_000);
    return () => window.clearInterval(interval);
  }, [connectionHealthy, isOnline, loadOrders, shopId]);

  const shopName = getLocalizedText(activeAssignment?.shops, 'name_en', 'name_hi', i18n.language);

  const navItems = [
    { to: '/shopkeeper', end: true, label: t('shopkeeper:nav.orders'), icon: 'orders' },
    { to: '/shopkeeper/scan', label: t('shopkeeper:nav.scanQr'), icon: 'scan' },
    { to: '/shopkeeper/menu', label: t('shopkeeper:nav.foodMenu'), icon: 'menu' },
    { to: '/shopkeeper/summary', label: t('shopkeeper:nav.sales'), icon: 'sales' }
  ];

  const connectionLabel = !isOnline
    ? t('shopkeeper:dashboard.connectionOffline')
    : connectionHealthy
      ? t('shopkeeper:dashboard.connectionLive')
      : t('shopkeeper:dashboard.connectionConnecting');
  const alertsEnabled = soundEnabled || voiceEnabled;
  const alertPlaybackActive = alertsEnabled && audioUnlocked;

  return (
    <div className="min-h-screen bg-slate-50 pb-[calc(5rem+env(safe-area-inset-bottom))] text-slate-900 lg:pb-0">
      <header className="sticky top-0 z-30 border-b border-stone-200 bg-white">
        <div className="mx-auto flex min-h-14 max-w-screen-2xl items-start justify-between gap-x-3 gap-y-2 px-2 py-2 max-[360px]:flex-wrap sm:h-[68px] sm:items-center sm:px-4 sm:py-0">
          <div className="flex min-w-0 flex-1 flex-col justify-center leading-tight max-[360px]:basis-full">
            <Link to="/shopkeeper" className="w-fit text-[11px] font-bold uppercase tracking-wide text-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700">{t('common:appName')}</Link>
            {authorizedAssignments.length > 1 ? (
              <select aria-label={t('shopkeeper:nav.shop')} value={activeAssignment?.shop_id || ''} onChange={(event) => setSelectedShopId(event.target.value)} className="max-w-full truncate border-0 bg-transparent p-0 text-sm font-bold text-stone-950 focus:ring-0">
                {authorizedAssignments.map((assignment) => <option key={assignment.id} value={assignment.shop_id}>{getLocalizedText(assignment.shops, 'name_en', 'name_hi', i18n.language)}</option>)}
              </select>
            ) : <span className="truncate text-sm font-bold text-stone-950">{shopName || t('common:appName')}</span>}
            <span role="status" className={`inline-flex w-fit max-w-full items-center gap-1 truncate text-xs font-semibold ${connectionHealthy ? 'text-emerald-800' : isOnline ? 'text-amber-800' : 'text-red-800'}`}>
              <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${connectionHealthy ? 'bg-emerald-600' : isOnline ? 'bg-amber-600' : 'bg-red-600'}`} />
              {connectionLabel}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
            <button type="button" onClick={toggleSoundAlerts} aria-label={alertPlaybackActive ? t('shopkeeper:actions.muteAlerts') : t('shopkeeper:actions.enableAlerts')} title={alertPlaybackActive ? t('shopkeeper:actions.muteAlerts') : t('shopkeeper:actions.enableAlerts')} className={`inline-flex h-12 w-12 items-center justify-center rounded-lg border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 ${alertPlaybackActive ? 'border-emerald-800 bg-emerald-800 text-white' : 'border-stone-300 bg-white text-stone-800'}`}>
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{alertPlaybackActive ? <><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/><path d="M20 5l1.5-1.5"/></> : <><path d="M18 9a6 6 0 0 0-10.5-4M6 9c0 7-3 7-3 9h11M10 21h4"/><path d="m3 3 18 18"/></>}</svg>
            </button>
            <LanguageSwitcher iconOnly className="!h-12 !w-12 !min-h-12 !min-w-12 border border-stone-300" />
            <ThemeSwitcher toggleOnly largeTouchTarget />
            <Link to="/shopkeeper/account" aria-label={t('shopkeeper:profile.myProfile')} title={t('shopkeeper:profile.myProfile')} className="inline-flex h-12 w-12 items-center justify-center rounded-lg border border-stone-300 bg-white text-stone-800 hover:bg-stone-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700">
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5" stroke="currentColor" strokeWidth="1.8"><circle cx="12" cy="8" r="3.5"/><path d="M5 20c.5-3.4 3.2-5.5 7-5.5s6.5 2.1 7 5.5"/></svg>
            </Link>
          </div>
        </div>
      </header>

      <div className="mx-auto flex max-w-screen-2xl flex-col gap-5 px-3 py-4 sm:px-5 lg:flex-row lg:gap-6 lg:px-6 lg:py-6">
        <aside className="hidden w-52 shrink-0 lg:block xl:w-56">
          <nav className="sticky top-24 space-y-1 rounded-xl border border-stone-200 bg-white p-2">
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `flex min-h-12 items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 ${
                    isActive
                      ? 'bg-emerald-800 text-white'
                      : 'text-stone-700 hover:bg-stone-100'
                  }`
                }
              >
                <NavigationIcon name={item.icon} />
                {item.label}
              </NavLink>
            ))}
          </nav>
        </aside>

        <main className="min-w-0 flex-1">
          {location.pathname !== '/shopkeeper' && <div className="mb-4"><BackButton to="/shopkeeper" /></div>}
          {ordersError && <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"><span>{ordersError}</span><button type="button" onClick={loadOrders} className="min-h-11 px-3 font-semibold underline">{t('common:retry')}</button></div>}
          {incomingOrderNotice && <div role="status" className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-950"><span>{incomingOrderNotice.reminder ? t('shopkeeper:alerts.unacceptedReminder', { token: incomingOrderNotice.token || '' }) : incomingOrderNotice.token ? t('orders:shopkeeper.newOrderAlertToken', { token: incomingOrderNotice.token }) : t('orders:shopkeeper.newOrderAlert')}</span><button type="button" onClick={() => setIncomingOrderNotice(null)} aria-label={t('common:close')} className="min-h-11 min-w-11 rounded-lg text-xl hover:bg-emerald-100">×</button></div>}
          {alertMessage && <div role="alert" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-950">{t(alertMessage)}</div>}
          <Outlet
            context={{
              activeAssignment,
              isOnline,
              realtimeConnected: connectionHealthy,
              orders,
              loadingOrders,
              ordersError,
              reloadOrders: loadOrders,
              soundEnabled,
              voiceEnabled,
              alertsEnabled,
              remindersEnabled,
              toggleSoundAlerts,
              testAlertSound,
              saveAlertPreferences: setAlertPreferences,
              speakOrder: (order) => speakOrder(order, true),
              stopOrderAlerts: cancelSpeech,
              announceQr,
              playPickupSuccess,
              playPickupFailure
            }}
          />
        </main>
      </div>

      {/* Large touch-friendly mobile/tablet bottom navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 border-t border-stone-200 bg-white pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_12px_rgba(28,25,23,0.06)] lg:hidden" aria-label={t('shopkeeper:nav.primary')}>
        {navItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              `flex min-h-16 flex-col items-center justify-center gap-1 px-1 text-center text-xs font-bold leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-700 ${
                item.icon === 'scan'
                  ? `rounded-2xl border-4 border-transparent bg-emerald-800 bg-clip-padding text-white hover:bg-emerald-900 ${isActive ? 'underline underline-offset-4' : ''}`
                  : (isActive ? (item.icon === 'orders' ? 'text-emerald-900' : 'bg-emerald-50 text-emerald-900') : 'text-stone-600 hover:bg-stone-50')
              }`
            }
          >
            <NavigationIcon name={item.icon} large={item.icon === 'scan'} />
            {item.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

function NavigationIcon({ name, large = false }) {
  const paths = {
    orders: <><path d="M5 6.5h14v13H5z"/><path d="M8 10h8M8 13.5h8M8 17h5"/><path d="M8 3.5h8"/></>,
    scan: <><path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4"/><path d="M8 8h2v2H8zM14 8h2v2h-2zM8 14h2v2H8zM14 14h2v2h-2z"/></>,
    menu: <><path d="M4 6h16M4 12h16M4 18h16"/><circle cx="7" cy="6" r="1"/><circle cx="17" cy="12" r="1"/><circle cx="9" cy="18" r="1"/></>,
    sales: <><path d="M4 19V5M4 19h16"/><path d="m7 15 4-4 3 2 5-6"/><path d="M15 7h4v4"/></>
  };
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className={large ? "h-6 w-6 shrink-0" : "h-5 w-5 shrink-0"} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}
