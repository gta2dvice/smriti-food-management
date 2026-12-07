import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { getLocalizedText } from '../../i18n/localizedContent.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { fetchShopOrders, subscribeToOrdersRealtime } from '../../services/orderService.js';
import DisplayPreferences from '../../components/common/DisplayPreferences.jsx';
import BackButton from '../../components/common/BackButton.jsx';
import { isNewVerifiedPaidOrderEvent } from '../../lib/orderTracking.js';
import { formatOrderToken } from '../../lib/orderToken.js';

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
  const { staffAssignments, preferences, setSoundPreference } = useAuth();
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
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [alertMessage, setAlertMessage] = useState('');
  const [incomingOrderNotice, setIncomingOrderNotice] = useState(null);
  const initialOrdersLoadedRef = useRef(false);
  const ordersShopIdRef = useRef(null);
  const ordersRequestRef = useRef(0);

  const authorizedAssignments = useMemo(() => staffAssignments.filter((s) => s.is_authorized), [staffAssignments]);
  const activeAssignment = authorizedAssignments.find((s) => s.shop_id === selectedShopId) || authorizedAssignments[0];
  const shopId = activeAssignment?.shop_id;
  const soundEnabled = preferences?.sound_enabled ?? false;

  const notifyNewOrder = useCallback(async (incoming) => {
    if (!isNewVerifiedPaidOrderEvent(incoming, shopId)) return;
    if (seenOrderIdsRef.current.has(incoming.id)) return;
    seenOrderIdsRef.current.add(incoming.id);
    if (seenOrderIdsRef.current.size > 500) {
      const oldestId = seenOrderIdsRef.current.values().next().value;
      seenOrderIdsRef.current.delete(oldestId);
    }
    setIncomingOrderNotice({ token: formatOrderToken(incoming) });
    if (!soundEnabled) return;
    if (!audioUnlocked) {
      setAlertMessage(t('shopkeeper:actions.audioBlocked'));
      return;
    }
    try {
      await playNewOrderChime(audioContextRef);
      setAlertMessage('');
    } catch {
      setAudioUnlocked(false);
      setAlertMessage(t('shopkeeper:actions.audioBlocked'));
    }
  }, [audioUnlocked, shopId, soundEnabled, t]);

  const loadOrders = useCallback(async ({ alertMissedEvents = false } = {}) => {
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
    if (!initialOrdersLoadedRef.current) {
      for (const order of paidNewOrders) seenOrderIdsRef.current.add(order.id);
      initialOrdersLoadedRef.current = true;
    } else if (alertMissedEvents) {
      for (const order of paidNewOrders) await notifyNewOrder(order);
    }
    setOrders(list);
    setLoadingOrders(false);
    return { data: list, error: null };
  }, [notifyNewOrder, shopId, t]);

  const handleOrderEvent = useCallback((payload) => notifyNewOrder(payload?.new), [notifyNewOrder]);

  const enableAlerts = useCallback(async () => {
    setAlertMessage('');
    // Construct/resume Web Audio synchronously from the button gesture so autoplay
    // policies can grant playback before any network preference write is awaited.
    const playbackPromise = playNewOrderChime(audioContextRef);
    const preferencePromise = setSoundPreference(true);
    const [playback, preference] = await Promise.allSettled([playbackPromise, preferencePromise]);
    const preferenceError = preference.status === 'rejected' || preference.value?.error;
    if (playback.status === 'fulfilled') {
      setAudioUnlocked(true);
      if (preferenceError) setAlertMessage(t('shopkeeper:actions.preferenceSaveError'));
      return;
    }
    setAudioUnlocked(false);
    setAlertMessage(preferenceError
      ? t('shopkeeper:actions.preferenceSaveError')
      : t('shopkeeper:actions.audioBlocked'));
  }, [setSoundPreference, t]);

  const muteAlerts = useCallback(async () => {
    const { error } = await setSoundPreference(false);
    setAlertMessage(error ? t('shopkeeper:actions.preferenceSaveError') : '');
  }, [setSoundPreference, t]);

  const toggleSoundAlerts = useCallback(() => {
    if (soundEnabled) return muteAlerts();
    return enableAlerts();
  }, [enableAlerts, muteAlerts, soundEnabled]);

  const playPickupSuccess = useCallback(async () => {
    if (!soundEnabled || !audioUnlocked) return;
    try {
      await playNewOrderChime(audioContextRef, 1046);
    } catch {
      setAudioUnlocked(false);
      setAlertMessage(t('shopkeeper:actions.audioBlocked'));
    }
  }, [audioUnlocked, soundEnabled, t]);

  const playPickupFailure = useCallback(async () => {
    if (!soundEnabled || !audioUnlocked) return;
    try {
      await playNewOrderChime(audioContextRef, 440);
    } catch {
      setAudioUnlocked(false);
      setAlertMessage(t('shopkeeper:actions.audioBlocked'));
    }
  }, [audioUnlocked, soundEnabled, t]);

  const testAlertSound = useCallback(async () => {
    setAlertMessage('');
    try {
      await playNewOrderChime(audioContextRef);
      setAudioUnlocked(true);
    } catch {
      setAudioUnlocked(false);
      setAlertMessage(t('shopkeeper:actions.audioBlocked'));
    }
  }, [t]);

  useEffect(() => {
    return () => {
      const context = audioContextRef.current;
      audioContextRef.current = null;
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
  }, [shopId]);

  useEffect(() => {
    loadOrders();
    if (!shopId) return undefined;
    return subscribeToOrdersRealtime({
      channelName: `shop-orders-${shopId}`,
      filter: `shop_id=eq.${shopId}`,
      onOrderEvent: () => loadOrders(),
      onNewOrder: handleOrderEvent,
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

  const shopName = getLocalizedText(activeAssignment?.shops, 'name_en', 'name_hi', i18n.language);

  const navItems = [
    { to: '/shopkeeper', end: true, label: t('shopkeeper:nav.dashboard') },
    { to: '/shopkeeper/scan', label: t('shopkeeper:nav.scanQr') },
    { to: '/shopkeeper/menu', label: t('shopkeeper:nav.availability') },
    { to: '/shopkeeper/summary', label: t('shopkeeper:nav.summary') }
  ];

  const connectionHealthy = isOnline && realtimeStatus !== 'CHANNEL_ERROR' && realtimeStatus !== 'CLOSED';

  return (
    <div className="min-h-screen bg-slate-50 pb-[calc(5rem+env(safe-area-inset-bottom))] text-slate-900 lg:pb-0">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-blue-700">
              {t('shopkeeper:title')}
            </p>
            <Link to="/shopkeeper" className="block text-lg font-bold text-slate-900 hover:text-emerald-900 sm:text-xl">
              {shopName || t('common:appName')}
            </Link>
            {authorizedAssignments.length > 1 && <label className="mt-1 flex items-center gap-2 text-xs text-slate-600">{t('shopkeeper:nav.shop')}: <select value={activeAssignment?.shop_id || ''} onChange={(e) => setSelectedShopId(e.target.value)} className="max-w-48 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-800">{authorizedAssignments.map((assignment) => <option key={assignment.id} value={assignment.shop_id}>{getLocalizedText(assignment.shops, 'name_en', 'name_hi', i18n.language)}</option>)}</select></label>}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold ${
                connectionHealthy ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${connectionHealthy ? 'bg-emerald-600' : 'bg-red-600'}`}
              />
              {connectionHealthy
                ? t('shopkeeper:dashboard.connectionLive')
                : t('shopkeeper:dashboard.connectionOffline')}
            </span>

            <button type="button" onClick={toggleSoundAlerts} className="min-h-11 rounded-lg border border-emerald-800 bg-emerald-800 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-900">
              {soundEnabled ? t('shopkeeper:actions.muteAlerts') : t('shopkeeper:actions.enableAlerts')}
            </button>
            <button
              type="button"
              onClick={testAlertSound}
              className="min-h-11 rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-semibold text-stone-800 hover:bg-stone-100"
            >
              {t('shopkeeper:actions.testSound')}
            </button>

            <DisplayPreferences />
            <Link to="/shopkeeper/account" className="flex min-h-11 items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100">{t('shopkeeper:profile.myProfile')}</Link>
          </div>
        </div>
      </header>

      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 lg:flex-row">
        <aside className="hidden w-56 shrink-0 lg:block">
          <nav className="space-y-1.5 rounded-xl border border-slate-200 bg-white p-3">
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `flex min-h-12 items-center rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors ${
                    isActive
                      ? 'bg-emerald-800 text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
        </aside>

        <main className="min-w-0 flex-1">
          {location.pathname !== '/shopkeeper' && <div className="mb-4"><BackButton to="/shopkeeper" /></div>}
          {ordersError && <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"><span>{ordersError}</span><button type="button" onClick={loadOrders} className="min-h-11 px-3 font-semibold underline">{t('common:retry')}</button></div>}
          {incomingOrderNotice && <div role="status" className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-950"><span>{incomingOrderNotice.token ? t('orders:shopkeeper.newOrderAlertToken', { token: incomingOrderNotice.token }) : t('orders:shopkeeper.newOrderAlert')}</span><button type="button" onClick={() => setIncomingOrderNotice(null)} aria-label={t('common:close')} className="min-h-11 min-w-11 rounded-lg text-xl hover:bg-emerald-100">×</button></div>}
          {alertMessage && <div role="alert" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-950">{alertMessage}</div>}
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
              toggleSoundAlerts,
              testAlertSound,
              playPickupSuccess,
              playPickupFailure
            }}
          />
        </main>
      </div>

      {/* Large touch-friendly mobile/tablet bottom navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-20 grid min-h-14 grid-cols-4 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden" aria-label={t('shopkeeper:nav.primary')}>
        {navItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              `flex min-h-14 items-center justify-center px-1 text-center text-xs font-semibold leading-tight ${
                isActive ? 'bg-blue-50 text-blue-700' : 'text-slate-600'
              }`
            }
          >
            {item.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
