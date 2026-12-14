import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { QRCodeSVG } from 'qrcode.react';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { fetchStudentOrders } from '../../services/orderService.js';
import { fetchOrderQrToken } from '../../services/qrService.js';
import { fetchPublicMenu, fetchPublicShopWorkload, fetchStudentMenu } from '../../services/menuService.js';
import { fetchHistoricalShopTraffic } from '../../services/studentFeatureService.js';
import { useCart } from '../../contexts/CartContext.jsx';
import { getLocalizedText } from '../../i18n/localizedContent.js';
import { formatCurrencyPaise, formatDateTimeIST, formatNumber } from '../../i18n/formatters.js';
import { getDemoMenuImage } from '../../lib/demoMenuImages.js';
import { getStatusEnteredAt } from '../../lib/shopkeeperOperations.js';
import { formatOrderToken } from '../../lib/orderToken.js';

const ACTIVE = new Set(['NEW', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP']);
const MAX_HOME_ORDERS = 3;
const DEMO_WORKLOAD = {
  low: { prep_order_count: 1, pickup_order_count: 1, wait_min_minutes: 3, wait_max_minutes: 5, estimate_available: true, workload_level: 'LESS_BUSY' },
  moderate: { prep_order_count: 5, pickup_order_count: 3, wait_min_minutes: 8, wait_max_minutes: 12, estimate_available: true, workload_level: 'MODERATE' },
  busy: { prep_order_count: 14, pickup_order_count: 4, wait_min_minutes: 15, wait_max_minutes: 25, estimate_available: true, workload_level: 'VERY_BUSY' }
};

function timeKey(date) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23' }).format(date));
  return hour >= 5 && hour < 12 ? 'morning' : hour < 17 && hour >= 12 ? 'afternoon' : hour < 21 && hour >= 17 ? 'evening' : 'night';
}

function TimeIllustration({ period }) {
  return <svg aria-hidden="true" viewBox="0 0 72 56" fill="none" className="h-12 w-16 shrink-0 sm:h-14 sm:w-20">
    {period === 'night' ? <><path d="M46 6a19 19 0 1 0 19 28A19 19 0 0 1 46 6Z" stroke="currentColor" strokeWidth="2"/><path d="m56 6 1.5 4L62 11.5 57.5 13 56 17l-1.5-4-4.5-1.5 4.5-1.5L56 6Z" fill="currentColor"/></> : <>
      <circle cx="48" cy="23" r="11" fill="currentColor" opacity=".8" />
      {period === 'morning' && <path d="M48 3v5m0 30v5M28 23h5m30 0h5M34 9l4 4m20 20 4 4m0-28-4 4M38 33l-4 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>}
      {period === 'afternoon' && <path d="M48 2v6m0 30v6M27 23h6m30 0h6M33 8l4 5m22 20 4 5m0-30-4 5M37 33l-4 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>}
      {period === 'evening' && <path d="M5 50c11-11 22-11 33 0 11-11 22-11 31 0" stroke="currentColor" strokeWidth="3" strokeLinecap="round"/>}
    </>}
  </svg>;
}

function LiveGreeting({ profile, language, t }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const period = timeKey(now);
  const dateText = new Intl.DateTimeFormat(language === 'hi' ? 'hi-IN' : 'en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long' }).format(now);
  const clockText = new Intl.DateTimeFormat(language === 'hi' ? 'hi-IN' : 'en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' }).format(now);
  const name = profile?.full_name?.trim()?.split(/\s+/)[0];
  return <div className={`student-greeting student-greeting-${period} flex min-h-24 items-center justify-between gap-3 overflow-hidden rounded-2xl px-4 py-3 sm:px-5`}>
    <div className="min-w-0">
      <p className="text-xs font-semibold uppercase tracking-wide opacity-75">{dateText}</p>
      <h1 className="mt-1 text-xl font-bold leading-7 sm:text-2xl">{t(`home.greeting.${period}`, { name: name ? `, ${name}` : '' })}</h1>
      <p className="mt-0.5 text-sm opacity-80">{clockText}</p>
    </div>
    <TimeIllustration period={period} />
  </div>;
}

function HistoricalTraffic({ shopId, language, t }) {
  const [state, setState] = useState({ loading: true, failed: false, available: false, periods: [] });
  useEffect(() => {
    if (!shopId) { setState({ loading: false, failed: false, available: false, periods: [] }); return undefined; }
    let active = true;
    fetchHistoricalShopTraffic(shopId).then(({ data, error }) => {
      if (!active) return;
      setState({ loading: false, failed: Boolean(error), available: !error && data?.sufficient === true && Array.isArray(data.periods) && data.periods.length > 0, periods: data?.periods || [] });
    }).catch(() => { if (active) setState({ loading: false, failed: true, available: false, periods: [] }); });
    return () => { active = false; };
  }, [shopId]);

  const dayKeys = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const max = Math.max(1, ...state.periods.map((period) => Number(period.average_orders_per_observed_week) || 0));
  return <section className="mt-3 border-t border-stone-100 pt-3" aria-labelledby="historical-traffic-heading">
    <h3 id="historical-traffic-heading" className="text-sm font-semibold text-stone-900">{t('student:smart.bestTimeTitle')}</h3>
    {state.loading ? <p className="mt-1 text-xs text-stone-600">{t('common:loading')}</p>
      : state.failed ? <p role="status" className="mt-1 text-xs leading-5 text-stone-600">{t('student:smart.bestTimeUnavailable')}</p>
        : !state.available ? <p className="mt-1 text-xs leading-5 text-stone-600">{t('student:smart.bestTimeInsufficient')}</p>
        : <>
          <p className="mt-1 text-xs leading-5 text-stone-600">{t('student:smart.bestTimeMethod')}</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {state.periods.slice(0, 4).map((period) => {
              const start = Number(period.interval_start_minute) || 0;
              const end = start + 30;
              const time = (minute) => new Intl.DateTimeFormat(language === 'hi' ? 'hi-IN' : 'en-IN', { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' }).format(new Date(Date.UTC(2020, 0, 1, Math.floor(minute / 60), minute % 60)));
              const average = Number(period.average_orders_per_observed_week) || 0;
              return <div key={`${period.weekday}:${start}`} className="rounded-lg bg-stone-50 px-2.5 py-2">
                <div className="flex justify-between gap-2 text-xs"><span className="font-medium text-stone-800">{t(`student:smart.weekdays.${dayKeys[Number(period.weekday)]}`)} · {time(start)}–{time(end)}</span><span className="tabular-nums text-stone-600">{formatNumber(average, language)}</span></div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-stone-200"><div className="h-full rounded-full bg-emerald-600" style={{ width: `${Math.max(8, (average / max) * 100)}%` }} /></div>
              </div>;
            })}
          </div>
          <p className="mt-2 text-xs leading-5 text-stone-600">{t('student:smart.bestTimeDisclaimer')}</p>
        </>}
  </section>;
}

function elapsedTime(order, now, language, t) {
  const preparingAt = order.status === 'PREPARING' ? getStatusEnteredAt(order, 'PREPARING') : null;
  const startedAt = preparingAt || getStatusEnteredAt(order, 'NEW') || order.payment_verified_at;
  const parsed = Date.parse(startedAt || '');
  if (!Number.isFinite(parsed)) return { label: t('orders:student.timerUnavailable') };
  const elapsedSeconds = Math.max(0, Math.floor((now - parsed) / 1000));
  if (order.status === 'PREPARING') {
    const minutes = formatNumber(Math.floor(elapsedSeconds / 60), language).padStart(2, language === 'hi' ? '०' : '0');
    const seconds = formatNumber(elapsedSeconds % 60, language).padStart(2, language === 'hi' ? '०' : '0');
    const label = t(preparingAt ? 'orders:student.preparationElapsed' : 'orders:student.confirmationElapsed');
    return { label: `${label}: ${minutes}:${seconds}` };
  }
  const totalMinutes = Math.floor(elapsedSeconds / 60);
  const time = totalMinutes >= 60
    ? t('home.elapsedHours', { hours: formatNumber(Math.floor(totalMinutes / 60), language), minutes: formatNumber(totalMinutes % 60, language) })
    : t('home.elapsedMinutes', { minutes: formatNumber(totalMinutes, language) });
  return { label: t('home.elapsedConfirmedShort', { time }) };
}

function CompactActiveOrderRow({ order, language, t }) {
  const [now, setNow] = useState(() => Date.now());
  const [ticket, setTicket] = useState(null);
  const [qrLoading, setQrLoading] = useState(false);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), order.status === 'PREPARING' ? 1000 : 60_000);
    return () => window.clearInterval(timer);
  }, [order.status]);
  const item = order.order_items?.[0];
  const imageUrl = item?.image_url || getDemoMenuImage(item?.name_snapshot_en);
  const token = formatOrderToken(order) || '—';
  const eligibleForQr = order.payment_status === 'PAID' && ACTIVE.has(order.status);
  const timer = order.status === 'READY_FOR_PICKUP' ? null : elapsedTime(order, now, language, t);
  const orderUrl = `/student/orders?pickup_order_id=${encodeURIComponent(order.id)}`;

  async function toggleQr() {
    if (ticket || qrLoading) {
      setTicket(null);
      return;
    }
    setQrLoading(true);
    try {
      const result = await fetchOrderQrToken(order.id);
      setTicket(result?.qr_payload ? { payload: result.qr_payload, expiresAt: result.expires_at } : { error: true });
    } catch {
      setTicket({ error: true });
    } finally {
      setQrLoading(false);
    }
  }

  return <li className="min-w-0 py-3 first:pt-0 last:pb-0">
    <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
      <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-stone-100 sm:h-14 sm:w-14">
        {imageUrl && <img src={imageUrl} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />}
      </div>
      <Link to={orderUrl} aria-label={t('home.openOrderTracker', { token })} className="min-w-0 flex-1 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700">
        <p className="truncate font-semibold leading-5 text-stone-950">{item ? getLocalizedText(item, 'name_snapshot_en', 'name_snapshot_hi', language) : t('home.activeOrder')}</p>
        <p className="truncate text-sm leading-5 text-stone-600">{token} <span aria-hidden="true">·</span> {t(`orders:status.${order.status}`)}</p>
        {order.status === 'READY_FOR_PICKUP'
          ? <p className="truncate text-xs font-semibold leading-4 text-emerald-800">{t('home.readyPickup')}</p>
          : <p className="truncate text-xs font-semibold leading-4 text-emerald-800">{timer.label}</p>}
      </Link>
      {eligibleForQr && <button type="button" aria-label={t('home.qrShortcut', { token })} aria-expanded={Boolean(ticket)} onClick={toggleQr} disabled={qrLoading} className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-stone-300 text-emerald-900 hover:border-emerald-700 hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 disabled:opacity-60">
        {qrLoading ? <span className="text-xs">…</span> : <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3z"/><path d="M14 14h3v3h-3zM18 18h3v3h-3zM18 14h3M14 19v2"/></svg>}
      </button>}
      <Link to={orderUrl} aria-label={t('home.openOrderTracker', { token })} className="inline-flex h-10 w-8 shrink-0 items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m9 18 6-6-6-6"/></svg>
      </Link>
    </div>
    {ticket && <div className="mt-3 rounded-xl border border-stone-200 p-3 text-center">
      {ticket.error ? <p role="alert" className="text-sm text-red-800">{t('qr:student.loadError')}</p> : <><QRCodeSVG value={ticket.payload} size={160} level="M" marginSize={4} fgColor="#000" bgColor="#fff" className="mx-auto h-auto max-w-full" title={t('qr:student.ticketTitle')} /><p className="mt-2 text-xs">{t('qr:student.expiresAt')}: {formatDateTimeIST(ticket.expiresAt, language)}</p></>}
    </div>}
  </li>;
}

function WorkloadCard({ selectedShop, workload, workloadAvailable, demo, demoScenario, setDemoScenario, language, t }) {
  const shown = demo ? DEMO_WORKLOAD[demoScenario] : workload;
  const countsAvailable = shown && shown.prep_order_count != null && shown.pickup_order_count != null
    && Number.isFinite(Number(shown.prep_order_count)) && Number.isFinite(Number(shown.pickup_order_count));
  const level = countsAvailable
    ? shown.workload_level || (Number(shown.prep_order_count) + Number(shown.pickup_order_count) >= 10 ? 'VERY_BUSY' : Number(shown.prep_order_count) + Number(shown.pickup_order_count) >= 5 ? 'MODERATE' : 'LESS_BUSY')
    : 'UNAVAILABLE';
  const tone = level === 'VERY_BUSY' ? 'text-red-800' : level === 'MODERATE' ? 'text-amber-800' : level === 'LESS_BUSY' ? 'text-emerald-800' : 'text-stone-600';
  const levelText = level === 'UNAVAILABLE' ? t('student:smart.unavailable') : t(`student:smart.level.${level}`);
  const estimate = countsAvailable && shown.estimate_available === true && shown.wait_min_minutes != null && shown.wait_max_minutes != null
    ? t('student:smart.waitRange', { min: formatNumber(shown.wait_min_minutes, language), max: formatNumber(shown.wait_max_minutes, language) })
    : t('student:smart.waitUnavailable');
  return <section className="rounded-xl border border-stone-200 bg-white px-3.5 py-3 sm:px-4" aria-label={t('home.workload')}>
    <details className="group">
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 [&::-webkit-details-marker]:hidden">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5 shrink-0 text-emerald-700" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 1.5M9 2h6"/></svg>
        <div className="min-w-0 flex-1">
          <p className="text-xs leading-4 text-stone-600">{t('home.estimatedCanteenWait')}</p>
          <p className="text-lg font-bold leading-6 tabular-nums text-stone-950">{estimate}</p>
        </div>
        <span className={`max-w-[40%] shrink-0 text-right text-xs font-semibold leading-4 ${tone}`}>{levelText}</span>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5 shrink-0 text-stone-500 transition-transform group-open:rotate-180" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m7 10 5 5 5-5"/></svg>
      </summary>
      <dl className="mt-2 grid grid-cols-3 gap-2 border-t border-stone-100 pt-2 text-center">
        <div><dt className="text-xs text-stone-600">{t('student:smart.activeOrdersLabel')}</dt><dd className="font-semibold tabular-nums">{countsAvailable ? formatNumber(Number(shown.prep_order_count) + Number(shown.pickup_order_count), language) : '—'}</dd></div>
        <div><dt className="text-xs text-stone-600">{t('student:smart.preparingCountLabel')}</dt><dd className="font-semibold tabular-nums">{countsAvailable ? formatNumber(shown.prep_order_count, language) : '—'}</dd></div>
        <div><dt className="text-xs text-stone-600">{t('student:smart.readyCountLabel')}</dt><dd className="font-semibold tabular-nums">{countsAvailable ? formatNumber(shown.pickup_order_count, language) : '—'}</dd></div>
      </dl>
      {!workloadAvailable && !demo && <p className="mt-2 text-xs text-stone-600">{t('student:smart.unavailable')}</p>}
      {!selectedShop && !demo && workloadAvailable && <p className="mt-2 text-xs text-stone-600">{t('student:smart.noCanteenSelected')}</p>}
      <HistoricalTraffic shopId={selectedShop?.id} language={language} t={t} />
    </details>
    {demo && <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-stone-100 pt-2">
      <p className="text-xs font-bold text-amber-900">{t('student:smart.demoData')}</p>
      <label className="flex items-center gap-1.5 text-xs font-semibold text-stone-700"><span>{t('student:smart.scenarioLabel')}</span><select value={demoScenario} onChange={(event) => { setDemoScenario(event.target.value); window.dispatchEvent(new window.CustomEvent('smriti:demo-workload', { detail: event.target.value })); }} className="min-h-8 max-w-36 rounded-lg border border-stone-300 bg-white px-2 text-xs text-stone-900">{['low', 'moderate', 'busy'].map((scenario) => <option key={scenario} value={scenario}>{t(`student:smart.scenario.${scenario}`)}</option>)}</select></label>
    </div>}
  </section>;
}

export default function StudentHomeSection() {
  const { t, i18n } = useTranslation(['student', 'orders', 'qr', 'common', 'menu']);
  const { profile } = useAuth();
  const { addItems, items: cartItems, shopId: cartShopId } = useCart();
  const [orders, setOrders] = useState([]);
  const [ordersAvailable, setOrdersAvailable] = useState(true);
  const [shops, setShops] = useState([]);
  const [menuItems, setMenuItems] = useState([]);
  const [workloads, setWorkloads] = useState(null);
  const [workloadAvailable, setWorkloadAvailable] = useState(false);
  const [demoScenario, setDemoScenario] = useState('low');
  const [reorderBusy, setReorderBusy] = useState(false);
  const [reorderMessage, setReorderMessage] = useState('');
  const demo = import.meta.env.DEV && import.meta.env.VITE_ENABLE_DEMO_DATA === 'true';

  useEffect(() => {
    if (!profile?.id) { setOrders([]); setOrdersAvailable(true); return undefined; }
    let alive = true;
    const refresh = async () => {
      const result = await fetchStudentOrders(profile.id);
      if (!alive) return;
      setOrdersAvailable(!result.error);
      if (!result.error) setOrders(result.data || []);
    };
    void refresh();
    const timer = window.setInterval(refresh, 30_000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [profile?.id]);

  useEffect(() => {
    let alive = true;
    const loadMenu = async () => {
      const menu = await fetchPublicMenu();
      if (alive && !menu.error) { setShops(menu.shops || []); setMenuItems(menu.items || []); }
    };
    const loadWorkload = async () => {
      const result = await fetchPublicShopWorkload();
      if (!alive) return;
      const list = result.data?.shops;
      if (!result.error && Array.isArray(list)) { setWorkloads(list); setWorkloadAvailable(true); }
      else setWorkloadAvailable(false);
    };
    void loadMenu();
    void loadWorkload();
    const timer = window.setInterval(() => { void loadMenu(); void loadWorkload(); }, 45_000);
    return () => { alive = false; window.clearInterval(timer); };
  }, []);

  const activeOrders = useMemo(() => orders.filter((order) => order.payment_status === 'PAID' && ACTIVE.has(order.status)), [orders]);
  const visibleOrders = activeOrders.slice(0, MAX_HOME_ORDERS);
  const selectedShop = shops.find((entry) => entry.id === activeOrders[0]?.shop_id) || shops[0] || null;
  const workload = workloads?.find((entry) => entry.shop_id === selectedShop?.id) || null;
  const previousOrder = profile?.role === 'STUDENT'
    ? orders.find((order) => order.status === 'COMPLETED' && order.payment_status === 'PAID' && (order.order_items || []).length > 0)
    : null;
  const previewItems = (previousOrder?.order_items || []).map((pastItem) => {
    const current = menuItems.find((item) => item.id === pastItem.food_item_id);
    return { pastItem, current };
  });

  async function handleOrderAgain() {
    if (!previousOrder || reorderBusy) return;
    setReorderBusy(true);
    setReorderMessage('');
    try {
      const currentMenu = await fetchStudentMenu();
      if (currentMenu.error) throw currentMenu.error;
      const liveItems = new Map((currentMenu.items || []).map((item) => [item.id, item]));
      const unavailable = [];
      const changed = [];
      const selections = [];
      for (const pastItem of previousOrder.order_items || []) {
        const item = liveItems.get(pastItem.food_item_id);
        const quantityAlreadyInCart = cartShopId === item?.shop_id ? (cartItems.find((entry) => entry.id === item.id)?.quantity || 0) : 0;
        const itemAvailable = item?.is_available === true;
        if (!itemAvailable) {
          unavailable.push(getLocalizedText(pastItem, 'name_snapshot_en', 'name_snapshot_hi', i18n.language));
          continue;
        }
        if (Number(item.price_paise) !== Number(pastItem.unit_price_paise)) {
          changed.push(`${getLocalizedText(pastItem, 'name_snapshot_en', 'name_snapshot_hi', i18n.language)} (${formatCurrencyPaise(pastItem.unit_price_paise, i18n.language)} → ${formatCurrencyPaise(item.price_paise, i18n.language)})`);
        }
        selections.push({ item, quantity: Number(pastItem.quantity), maxQuantity: Number.POSITIVE_INFINITY, available: true, alreadyInCart: quantityAlreadyInCart });
      }
      if (!selections.length) { setReorderMessage(t('student:smart.orderAgainUnavailable')); return; }
      if (!addItems(selections.map(({ item, quantity, maxQuantity }) => ({ item, quantity, maxQuantity })), () => window.confirm(t('orders:cart.differentShopConfirm')))) return;
      setReorderMessage(t('student:smart.orderAgainResult', {
        unavailable: unavailable.length ? unavailable.join(', ') : t('student:smart.none'),
        changed: changed.length ? changed.join(', ') : t('student:smart.none')
      }));
    } catch {
      setReorderMessage(t('student:smart.orderAgainError'));
    } finally { setReorderBusy(false); }
  }

  return <section id="student-home" className="space-y-3 scroll-mt-20" aria-label={t('home.title')}>
    <LiveGreeting profile={profile} language={i18n.language} t={t} />
    {activeOrders.length > 0 && <section className="rounded-2xl border border-stone-200 bg-white px-4 py-3 sm:px-5" aria-labelledby="active-orders-heading">
      <div className="flex items-center justify-between gap-3 pb-2">
        <h2 id="active-orders-heading" className="font-bold text-stone-950">{t('home.activeOrdersTitle')}</h2>
        <span className="shrink-0 text-sm text-stone-600">{t('home.activeOrdersCount', { count: formatNumber(activeOrders.length, i18n.language) })}</span>
      </div>
      <ul className="divide-y divide-stone-200">
        {visibleOrders.map((order) => <CompactActiveOrderRow key={order.id} order={order} language={i18n.language} t={t} />)}
      </ul>
      {activeOrders.length > MAX_HOME_ORDERS && <Link to="/student/orders" className="mt-2 inline-flex min-h-10 items-center text-sm font-semibold text-emerald-800 hover:text-emerald-950">{t('home.viewAllOrders')}<span className="ml-1" aria-hidden="true">→</span></Link>}
    </section>}
    {profile && !ordersAvailable && <p role="status" className="text-sm text-stone-600">{t('home.ordersUnavailable')}</p>}
    <WorkloadCard selectedShop={selectedShop} workload={workload} workloadAvailable={workloadAvailable} demo={demo} demoScenario={demoScenario} setDemoScenario={setDemoScenario} language={i18n.language} t={t} />
    {previousOrder && <section className="rounded-xl border border-stone-200 bg-white px-3.5 py-3 sm:px-4" aria-labelledby="home-order-again-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h2 id="home-order-again-heading" className="text-sm font-bold text-stone-950">{t('student:smart.orderAgainTitle')}</h2>
          <ul className="mt-1 flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-xs text-stone-700">
            {previewItems.slice(0, 3).map(({ pastItem, current }) => <li key={pastItem.id} className="inline-flex min-w-0 items-center gap-1.5">
              {current?.image_url && <img src={current.image_url} alt="" loading="lazy" decoding="async" className="h-6 w-6 rounded-md object-cover" />}
              <span className="max-w-32 truncate">{current ? getLocalizedText(current, 'name_en', 'name_hi', i18n.language) : getLocalizedText(pastItem, 'name_snapshot_en', 'name_snapshot_hi', i18n.language)}</span>
              <span className="font-semibold tabular-nums">{current?.price_paise != null ? formatCurrencyPaise(current.price_paise, i18n.language) : t('student:smart.itemUnavailable')}</span>
              <span className={`text-[10px] font-semibold ${current?.is_available ? 'text-emerald-800' : 'text-stone-600'}`}>{current?.is_available ? t('menu:student.availableTag') : t('menu:student.unavailableTag')}</span>
            </li>)}
            {previewItems.length > 3 && <li>{t('student:smart.moreOrderItems', { count: formatNumber(previewItems.length - 3, i18n.language) })}</li>}
          </ul>
          <p className="mt-1 text-[11px] leading-4 text-stone-600">{t('student:smart.orderAgainStockNote')}</p>
        </div>
        <button type="button" disabled={reorderBusy} onClick={handleOrderAgain} className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-lg bg-emerald-800 px-3 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-60">{reorderBusy ? t('student:smart.orderAgainLoading') : t('orders:student.orderAgain')}</button>
      </div>
      {reorderMessage && <p role="status" className="mt-2 text-xs leading-5 text-stone-700">{reorderMessage}</p>}
    </section>}
  </section>;
}
