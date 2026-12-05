import { useCallback, useEffect, useRef, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { fetchShopOrders, subscribeToOrdersRealtime } from '../../services/orderService.js';
import LanguageSwitcher from '../../components/common/LanguageSwitcher.jsx';

function playNewOrderChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.35);
  } catch {
    // Ignore Web Audio restrictions when autoplay policy blocks audio
  }
}

export default function ShopkeeperLayout() {
  const { t, i18n } = useTranslation(['shopkeeper', 'orders', 'common']);
  const { staffAssignments, preferences, toggleSoundPreference, signOut } = useAuth();
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [realtimeStatus, setRealtimeStatus] = useState('CONNECTING');
  const [orders, setOrders] = useState([]);
  const [loadingOrders, setLoadingOrders] = useState(true);
  const seenNewIdsRef = useRef(null);

  const activeAssignment = staffAssignments.find((s) => s.is_authorized) || staffAssignments[0];
  const shopId = activeAssignment?.shop_id;
  const soundEnabled = preferences?.sound_enabled ?? true;

  const loadOrders = useCallback(async () => {
    if (!shopId) {
      setLoadingOrders(false);
      return;
    }
    const { data } = await fetchShopOrders(shopId);
    const list = data || [];
    const newIds = new Set(list.filter((o) => o.status === 'NEW').map((o) => o.id));
    if (seenNewIdsRef.current !== null && soundEnabled) {
      const hasBrandNew = [...newIds].some((id) => !seenNewIdsRef.current.has(id));
      if (hasBrandNew) playNewOrderChime();
    }
    seenNewIdsRef.current = newIds;
    setOrders(list);
    setLoadingOrders(false);
  }, [shopId, soundEnabled]);

  useEffect(() => {
    loadOrders();
    if (!shopId) return undefined;
    return subscribeToOrdersRealtime({
      channelName: `shop-orders-${shopId}`,
      filter: `shop_id=eq.${shopId}`,
      onOrderEvent: loadOrders,
      onStatusChange: setRealtimeStatus,
      onReconnectResync: loadOrders
    });
  }, [loadOrders, shopId]);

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

  const shopName =
    i18n.language === 'hi'
      ? activeAssignment?.shops?.name_hi || activeAssignment?.shops?.name_en
      : activeAssignment?.shops?.name_en;

  const navItems = [
    { to: '/shop', end: true, label: t('shopkeeper:nav.dashboard') },
    { to: '/shop/new', label: t('shopkeeper:nav.newOrders') },
    { to: '/shop/preparing', label: t('shopkeeper:nav.preparing') },
    { to: '/shop/ready', label: t('shopkeeper:nav.ready') },
    { to: '/shop/scan', label: t('shopkeeper:nav.scanQr') },
    { to: '/shop/menu', label: t('shopkeeper:nav.availability') }
  ];

  const connectionHealthy = isOnline && realtimeStatus !== 'CHANNEL_ERROR' && realtimeStatus !== 'CLOSED';

  return (
    <div className="min-h-screen bg-slate-50 pb-20 text-slate-900 md:pb-0">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-blue-700">
              {t('shopkeeper:title')}
            </p>
            <h1 className="text-lg font-bold text-slate-900 sm:text-xl">
              {shopName || t('common:appName')}
            </h1>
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

            <button
              type="button"
              onClick={toggleSoundPreference}
              className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
            >
              {soundEnabled
                ? t('shopkeeper:actions.unmuteAlerts')
                : t('shopkeeper:actions.muteAlerts')}
            </button>

            <LanguageSwitcher />

            <NavLink
              to="/shop/summary"
              className="flex min-h-11 items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
            >
              {t('shopkeeper:nav.summary')}
            </NavLink>

            <button
              type="button"
              onClick={signOut}
              className="min-h-11 rounded-lg border border-red-300 bg-white px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50"
            >
              {t('common:signOut')}
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 md:flex-row">
        <aside className="hidden w-56 shrink-0 md:block">
          <nav className="space-y-1.5 rounded-xl border border-slate-200 bg-white p-3">
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `flex min-h-12 items-center rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors ${
                    isActive
                      ? 'bg-blue-700 text-white'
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
          <Outlet
            context={{
              activeAssignment,
              isOnline: connectionHealthy,
              orders,
              loadingOrders,
              reloadOrders: loadOrders
            }}
          />
        </main>
      </div>

      {/* Large touch-friendly mobile/tablet bottom navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t border-slate-200 bg-white md:hidden">
        {navItems.slice(1).map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            className={({ isActive }) =>
              `flex min-h-14 items-center justify-center px-1 text-center text-[11px] font-semibold leading-tight ${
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
