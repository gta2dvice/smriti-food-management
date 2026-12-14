import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useOutletContext, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { fetchShopSurplusOffers } from '../../services/menuService.js';
import { ROLES } from '../../lib/roles.js';
import { formatCurrencyPaise, formatDateTimeIST, formatNumber } from '../../i18n/formatters.js';
import { getLocalizedText } from '../../i18n/localizedContent.js';
import {
  createOrderActionGuard,
  formatOrderBusinessDate,
  getActivePaidOrders,
  getHumanWaitTime,
  getIndiaBusinessDate,
  getKitchenPrepSummary,
  getQueueEnteredAt,
  isPreparationOverdue,
  mergeOrdersWithRecovery,
  reconcileRecoveryOrders,
  splitOrdersByBusinessDate
} from '../../lib/shopkeeperOperations.js';
import { formatOrderToken, isPreviousTokenBusinessDate } from '../../lib/orderToken.js';
const ShopkeeperQrScanPage = lazy(() => import('./ShopkeeperQrScanPage.jsx'));
import {
  acceptOrder,
  fetchDailySummary,
  fetchShopRatingSummary,
  initiateOrderRefund,
  markOrderPreparing,
  markOrderReady,
  rejectOrder
} from '../../services/orderService.js';

export function ShopkeeperDashboardHome() {
  const { t, i18n } = useTranslation(['shopkeeper', 'orders', 'common', 'feedback']);
  const {
    orders = [], loadingOrders, activeAssignment, reloadOrders, isOnline,
    ordersError, voiceEnabled, speakOrder
  } = useOutletContext();
  const { profile } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedFilter = searchParams.get('status');
  const filter = ['NEW', 'PREPARING', 'READY'].includes(requestedFilter) ? requestedFilter : 'ALL';
  const [busyIds, setBusyIds] = useState(() => new Set());
  const actionGuardRef = useRef(createOrderActionGuard());
  const [recoveryOrders, setRecoveryOrders] = useState({});
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [scanningOrder, setScanningOrder] = useState(null);
  const [scannerBusy, setScannerBusy] = useState(false);
  const [clock, setClock] = useState(Date.now());
  const [ratingSummary, setRatingSummary] = useState(null);
  const [ratingLoadError, setRatingLoadError] = useState(false);
  const [showTraining, setShowTraining] = useState(false);
  const lang = i18n.language;

  useEffect(() => {
    if (!profile?.id) return;
    const key = `smriti_shopkeeper_training_v1:${profile.id}`;
    const isReopen = searchParams.get('training') === '1';
    try {
      setShowTraining(isReopen || window.localStorage.getItem(key) !== 'done');
    } catch {
      setShowTraining(isReopen);
    }
  }, [profile?.id, searchParams]);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (profile?.role !== ROLES.SHOPKEEPER || !activeAssignment?.shop_id) return undefined;
    let active = true;
    fetchShopRatingSummary(activeAssignment.shop_id).then(({ data, error }) => {
      if (!active) return;
      setRatingLoadError(Boolean(error));
      setRatingSummary(error ? null : data);
    }).catch(() => {
      if (active) setRatingLoadError(true);
    });
    return () => { active = false; };
  }, [activeAssignment?.shop_id, profile?.role]);

  const displayedOrders = useMemo(() => mergeOrdersWithRecovery(orders, recoveryOrders), [orders, recoveryOrders]);
  const activeOrders = useMemo(() => getActivePaidOrders(displayedOrders), [displayedOrders]);
  const { older: olderOrders } = useMemo(
    () => splitOrdersByBusinessDate(activeOrders, getIndiaBusinessDate(clock)),
    [activeOrders, clock]
  );
  const visibleOrders = useMemo(() => getActivePaidOrders(activeOrders, filter), [activeOrders, filter]);
  const kitchenPrepSummary = useMemo(() => getKitchenPrepSummary(activeOrders, lang), [activeOrders, lang]);
  const counts = useMemo(() => ({
    NEW: activeOrders.filter((order) => order.status === 'NEW').length,
    PREPARING: activeOrders.filter((order) => order.status === 'ACCEPTED' || order.status === 'PREPARING').length,
    READY: activeOrders.filter((order) => order.status === 'READY_FOR_PICKUP').length
  }), [activeOrders]);
  const refundOrders = useMemo(() => displayedOrders.filter((order) => order.payment_status === 'REFUND_ELIGIBLE'), [displayedOrders]);
  const completedOrders = useMemo(() => displayedOrders.filter((order) => order.status === 'COMPLETED' && order.payment_status === 'PAID'), [displayedOrders]);
  const otherHistoryOrders = useMemo(() => displayedOrders.filter((order) =>
    order.payment_status !== 'REFUND_ELIGIBLE'
    && (['CANCELLED', 'REJECTED'].includes(order.status)
      || ['REFUND_PENDING', 'REFUNDED'].includes(order.payment_status))
  ), [displayedOrders]);

  function selectFilter(nextFilter) {
    setSearchParams(nextFilter === 'ALL' ? {} : { status: nextFilter });
  }

  function dismissTraining() {
    try {
      window.localStorage.setItem(`smriti_shopkeeper_training_v1:${profile?.id}`, 'done');
    } catch { /* The guide remains dismissible when local storage is unavailable. */ }
    setShowTraining(false);
    if (searchParams.has('training')) {
      const next = new window.URLSearchParams(searchParams);
      next.delete('training');
      setSearchParams(next, { replace: true });
    }
  }

  async function runAction(orderId, action) {
    return actionGuardRef.current(orderId, async () => {
      setErrorMessage('');
      setSuccessMessage('');
      setBusyIds((current) => new Set(current).add(orderId));
      let actionResult = null;
      let actionError = null;
      try {
        actionResult = await action();
        actionError = actionResult?.error || null;
      } catch (error) {
        actionError = error;
      }

      const returnedOrder = Array.isArray(actionResult?.data) ? actionResult.data[0] : actionResult?.data;
      if (returnedOrder?.status) {
        const existingOrder = orders.find((order) => order.id === orderId);
        setRecoveryOrders((current) => ({
          ...current,
          [orderId]: {
            ...(existingOrder || {}),
            ...returnedOrder,
            id: orderId,
            payment_status: returnedOrder.payment_status || existingOrder?.payment_status
          }
        }));
      }

      let refreshResult;
      try {
        refreshResult = await reloadOrders?.();
      } catch (error) {
        refreshResult = { error };
      }
      if (Array.isArray(refreshResult?.data) && !refreshResult.error) {
        setRecoveryOrders((current) => reconcileRecoveryOrders(current, refreshResult.data));
      }

      if (actionError) {
        setErrorMessage(t('shopkeeper:dashboard.actionFailed'));
        setBusyIds((current) => {
          const next = new Set(current);
          next.delete(orderId);
          return next;
        });
        return false;
      }

      if (!refreshResult?.error) {
        setRecoveryOrders((current) => {
          if (!Object.prototype.hasOwnProperty.call(current, orderId)) return current;
          const next = { ...current };
          delete next[orderId];
          return next;
        });
      }
      setSuccessMessage(t('shopkeeper:dashboard.statusUpdated'));
      setBusyIds((current) => {
        const next = new Set(current);
        next.delete(orderId);
        return next;
      });
      return true;
    });
  }

  async function handleReject(order) {
    const reason = window.prompt(t('orders:shopkeeper.rejectPrompt'));
    if (!reason || reason.trim().length < 2) return;
    if (!window.confirm(t('orders:shopkeeper.rejectConfirm'))) return;
    await runAction(order.id, () => rejectOrder(order.id, reason.trim()));
  }

  const selectAuthorizedRole = profile?.role === ROLES.SHOPKEEPER || profile?.role === ROLES.KITCHEN_STAFF;

  return (
    <div className="space-y-3">
      <h1 className="text-xl font-bold leading-7 text-stone-950">{t('shopkeeper:nav.orders')}</h1>

      <div role="group" aria-label={t('shopkeeper:dashboard.queueFilters')} className="grid grid-cols-4 gap-1.5 sm:gap-2">
        <QueueFilter label={t('shopkeeper:dashboard.filterAll')} value={loadingOrders ? '…' : formatNumber(activeOrders.length, lang)} active={filter === 'ALL'} onClick={() => selectFilter('ALL')} />
        <QueueFilter label={t('shopkeeper:dashboard.filterNew')} value={loadingOrders ? '…' : formatNumber(counts.NEW, lang)} active={filter === 'NEW'} onClick={() => selectFilter('NEW')} />
        <QueueFilter label={t('shopkeeper:dashboard.filterPreparing')} value={loadingOrders ? '…' : formatNumber(counts.PREPARING, lang)} active={filter === 'PREPARING'} onClick={() => selectFilter('PREPARING')} />
        <QueueFilter label={t('shopkeeper:dashboard.filterReady')} value={loadingOrders ? '…' : formatNumber(counts.READY, lang)} active={filter === 'READY'} onClick={() => selectFilter('READY')} />
      </div>

      {errorMessage && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-900">{errorMessage}</p>}
      {successMessage && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-950">{successMessage}</p>}

      {loadingOrders ? (
        <div className="rounded-xl border border-stone-200 bg-white p-6 text-sm text-stone-600">{t('common:loading')}</div>
      ) : !activeAssignment ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-950">{t('shopkeeper:dashboard.noAssignedShop')}</div>
      ) : ordersError && visibleOrders.length === 0 ? (
        <div role="status" className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm font-medium text-red-900">{t('shopkeeper:dashboard.ordersLoadError')}</div>
      ) : visibleOrders.length === 0 ? (
        <div className="rounded-xl border border-stone-200 bg-white p-7 text-center">
          <h2 className="text-lg font-bold text-stone-950">{filter === 'ALL' ? t('shopkeeper:dashboard.emptyToday') : filter === 'NEW' ? t('shopkeeper:dashboard.emptyNew') : filter === 'PREPARING' ? t('shopkeeper:dashboard.emptyPreparing') : t('shopkeeper:dashboard.emptyReady')}</h2>
          <p className="mt-1 text-sm leading-6 text-stone-600">{t('shopkeeper:dashboard.emptyTodayDescription')}</p>
        </div>
      ) : (
        <div className="grid items-start gap-3 lg:grid-cols-2" aria-live="polite" aria-relevant="additions text">
          {visibleOrders.map((order) => {
            const overdue = isPreparationOverdue(order, clock);
            const statusLabel = t(`orders:status.${order.status}`);
            const elapsed = getHumanWaitTime(order, clock);
            const waitingText = elapsed.unit === 'justNow' || elapsed.unit === 'yesterday' || elapsed.unit === 'unknown'
              ? t(`shopkeeper:dashboard.wait.${elapsed.unit}`)
              : t(`shopkeeper:dashboard.wait.${elapsed.unit}`, { count: formatNumber(elapsed.count, lang) });
            const busy = busyIds.has(order.id);
            return (
              <article key={order.id} className={`min-w-0 rounded-xl border bg-white p-3 shadow-xs sm:p-4 ${overdue ? 'border-amber-400 ring-1 ring-amber-200' : order.status === 'NEW' ? 'border-emerald-300' : 'border-stone-200'}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <h2 className="text-3xl font-extrabold leading-none tabular-nums text-stone-950">{formatOrderToken(order) || t('orders:student.tokenPending')}</h2>
                      {isPreviousTokenBusinessDate(order) && <span className="rounded-md bg-amber-100 px-2 py-1 text-xs font-bold text-amber-950">{t('shopkeeper:dashboard.previousDayOrder')} · {formatOrderBusinessDate(order, lang)}</span>}
                    </div>
                    <p className="mt-2 text-sm font-semibold text-stone-900">{statusLabel}<span className="mx-1.5 text-stone-400" aria-hidden="true">·</span><span className="font-medium text-stone-600">{formatDateTimeIST(getQueueEnteredAt(order), lang)}</span></p>
                  </div>
                  {order.status === 'NEW' && voiceEnabled && (
                    <button type="button" onClick={() => speakOrder?.(order)} className="inline-flex min-h-12 min-w-12 shrink-0 items-center justify-center rounded-lg border border-stone-300 text-stone-800 hover:bg-stone-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700" aria-label={t('shopkeeper:actions.replayAnnouncement')} title={t('shopkeeper:actions.replayAnnouncement')}>
                      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 9v6h4l5 4V5L8 9H4Z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11"/></svg>
                    </button>
                  )}
                </div>

                <p className={`mt-1 text-sm ${overdue ? 'font-semibold text-amber-900' : 'text-stone-600'}`}>{t('shopkeeper:dashboard.waitingTime', { wait: waitingText })}{overdue && <span className="ml-2">{t('shopkeeper:dashboard.longWait')}</span>}</p>

                <ul className="mt-3 divide-y divide-stone-200 border-y border-stone-200 text-base">
                  {(order.order_items || []).map((item) => (
                    <li key={item.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2 py-2.5">
                      <span className="min-w-10 rounded-md bg-stone-100 px-1.5 py-1 text-center text-lg font-extrabold leading-6 tabular-nums text-stone-950">{formatNumber(item.quantity, lang)}×</span>
                      <span className="min-w-0 break-words pt-1 font-semibold leading-6 text-stone-900">{getLocalizedText(item, 'name_snapshot_en', 'name_snapshot_hi', lang)}</span>
                      <span className="pt-1 text-sm font-semibold leading-6 tabular-nums text-stone-700">{formatCurrencyPaise(item.line_total_paise, lang)}</span>
                    </li>
                  ))}
                </ul>

                {order.special_instructions && (
                  <p className="mt-3 break-words rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm font-medium leading-6 text-amber-950">
                    <span className="font-bold">{t('orders:shopkeeper.instructions')}:</span> {order.special_instructions}
                  </p>
                )}

                <div className="mt-2 flex items-center justify-between gap-3 text-base font-bold text-stone-950">
                  <span>{t('shopkeeper:dashboard.totalPaid')}</span>
                  <span className="tabular-nums">{formatCurrencyPaise(order.total_paise, lang)}</span>
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  {order.status === 'NEW' && (
                    <button type="button" disabled={!isOnline || busy || !selectAuthorizedRole} onClick={() => runAction(order.id, () => acceptOrder(order.id))} className="min-h-12 w-full rounded-lg bg-emerald-800 px-4 py-2.5 text-base font-bold text-white hover:bg-emerald-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50">
                      {busy ? t('common:saving') : t('orders:shopkeeper.acceptBtn')}
                    </button>
                  )}
                  {order.status === 'ACCEPTED' && (
                    <button type="button" disabled={!isOnline || busy || !selectAuthorizedRole} onClick={() => runAction(order.id, () => markOrderPreparing(order.id))} className="min-h-12 w-full rounded-lg bg-amber-700 px-4 py-2.5 text-base font-bold text-white hover:bg-amber-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-700 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50">
                      {busy ? t('common:saving') : t('shopkeeper:actions.startPreparing')}
                    </button>
                  )}
                  {order.status === 'PREPARING' && (
                    <button type="button" disabled={!isOnline || busy || !selectAuthorizedRole} onClick={() => runAction(order.id, () => markOrderReady(order.id))} className="min-h-12 w-full rounded-lg bg-emerald-800 px-4 py-2.5 text-base font-bold text-white hover:bg-emerald-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50">
                      {busy ? t('common:saving') : t('shopkeeper:actions.markReady')}
                    </button>
                  )}
                  {order.status === 'READY_FOR_PICKUP' && (
                    <button type="button" disabled={!isOnline} onClick={() => setScanningOrder(order)} className="min-h-12 w-full rounded-lg bg-stone-950 px-4 py-2.5 text-base font-bold text-white hover:bg-stone-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stone-700 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50">
                      {t('shopkeeper:actions.scanCollect')}
                    </button>
                  )}
                  {['NEW', 'ACCEPTED'].includes(order.status) && selectAuthorizedRole && (
                    <button type="button" disabled={!isOnline || busy} onClick={() => handleReject(order)} className="ml-auto min-h-12 rounded-lg px-3 py-2 text-sm font-semibold text-red-800 underline-offset-2 hover:bg-red-50 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-700 disabled:opacity-50">
                      {t('orders:shopkeeper.rejectBtn')}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {kitchenPrepSummary.length > 0 && (
        <details className="rounded-lg border border-stone-200 bg-white">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-sm font-bold text-stone-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 [&::-webkit-details-marker]:hidden"><span>{t('shopkeeper:dashboard.prepSummary')}</span><span aria-hidden="true">⌄</span></summary>
          <div className="border-t border-stone-200 px-3 pb-3 pt-2">
            {olderOrders.some((order) => ['NEW', 'ACCEPTED', 'PREPARING'].includes(order.status)) && <p className="mb-2 text-sm text-stone-600">{t('shopkeeper:dashboard.prepSummaryIncludesOlder')}</p>}
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{kitchenPrepSummary.map((item) => <li key={item.key} className="flex items-center justify-between gap-3 rounded-lg bg-stone-50 px-3 py-2"><span className="break-words font-semibold text-stone-900">{item.name}</span><span className="shrink-0 rounded-md bg-white px-2 py-1 text-base font-extrabold text-stone-950">{formatNumber(item.quantity, lang)}</span></li>)}</ul>
          </div>
        </details>
      )}

      {refundOrders.length > 0 && (
        <section className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4 sm:p-5">
          <h2 className="text-lg font-bold text-amber-950">{t('shopkeeper:dashboard.refundsHeading')}</h2>
          {refundOrders.map((order) => (
            <div key={order.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-white p-3">
              <div><p className="font-bold text-stone-950">{formatOrderToken(order) || t('orders:student.tokenPending')}</p>{isPreviousTokenBusinessDate(order) && <p className="text-xs font-semibold text-amber-900">{t('shopkeeper:dashboard.previousDayOrder')}</p>}<p className="text-sm text-stone-700">{formatCurrencyPaise(order.total_paise, lang)}</p></div>
              <button type="button" disabled={!isOnline || busyIds.has(order.id) || profile?.role !== ROLES.SHOPKEEPER} onClick={() => runAction(order.id, () => initiateOrderRefund(order.id))} className="min-h-11 rounded-lg border border-amber-500 px-4 py-2 text-sm font-bold text-amber-950 hover:bg-amber-100 disabled:opacity-50">
                {t('orders:shopkeeper.initiateRefundBtn')}
              </button>
            </div>
          ))}
        </section>
      )}

      <details className="rounded-xl border border-stone-200 bg-white">
        <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-base font-bold text-stone-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 [&::-webkit-details-marker]:hidden">
          {t('shopkeeper:dashboard.recentHistory', { count: formatNumber(completedOrders.length + otherHistoryOrders.length, lang) })}
          <span aria-hidden="true" className="text-xl font-normal">⌄</span>
        </summary>
        <div className="space-y-5 border-t border-stone-200 p-4">
          {completedOrders.length > 0 && <section>
            <h2 className="mb-2 text-sm font-bold text-stone-900">{t('orders:status.COMPLETED')}</h2>
            <ShopkeeperHistoryList orders={completedOrders} t={t} lang={lang} />
          </section>}
          {otherHistoryOrders.length > 0 && <section>
            <h2 className="mb-2 text-sm font-bold text-stone-900">{t('shopkeeper:dashboard.otherHistory')}</h2>
            <ShopkeeperHistoryList orders={otherHistoryOrders} t={t} lang={lang} />
          </section>}
          {completedOrders.length + otherHistoryOrders.length === 0 && <p className="text-sm text-stone-600">{t('shopkeeper:dashboard.emptyCompleted')}</p>}
          <Link to="/shopkeeper/summary" className="inline-flex min-h-11 items-center rounded-lg border border-stone-300 px-4 py-2 text-sm font-bold text-stone-800 hover:bg-stone-50">{t('shopkeeper:nav.summary')}</Link>
        </div>
      </details>

      {showTraining && <StaffTrainingGuide t={t} onDismiss={dismissTraining} />}

      {scanningOrder && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-stone-950/60 p-3 sm:items-center sm:p-6" onMouseDown={(event) => { if (!scannerBusy && event.target === event.currentTarget) setScanningOrder(null); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="order-qr-title" className="my-2 w-full max-w-2xl rounded-2xl bg-stone-50 p-4 shadow-xl sm:my-6 sm:p-6">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div><h2 id="order-qr-title" className="text-lg font-bold text-stone-950">{t('shopkeeper:dashboard.scanForOrder', { order: formatOrderToken(scanningOrder) || t('orders:student.tokenPending') })}</h2><p className="text-sm text-stone-600">{t('shopkeeper:dashboard.orderMatchRequired')}</p></div>
              <button type="button" disabled={scannerBusy || busyIds.has(scanningOrder.id)} onClick={() => setScanningOrder(null)} className="min-h-11 min-w-11 rounded-lg border border-stone-300 bg-white px-3 text-lg font-bold text-stone-800 disabled:opacity-50" aria-label={t('common:close')}>×</button>
            </div>
            <Suspense fallback={<p className="rounded-lg bg-white p-5 text-sm text-stone-700">{t('common:loading')}</p>}>
              <ShopkeeperQrScanPage expectedOrder={scanningOrder} onBusyChange={setScannerBusy} />
            </Suspense>
          </section>
        </div>
      )}

      {profile?.role === ROLES.SHOPKEEPER && (
        <section className="rounded-xl border border-stone-200 bg-white p-5">
          <h2 className="text-base font-bold text-stone-950">{t('shopkeeper:dashboard.ratingSummary')}</h2>
          {ratingLoadError ? (
            <p role="status" className="mt-2 text-sm text-stone-600">{t('feedback:loadError')}</p>
          ) : (
            <div className="mt-3 flex flex-wrap gap-x-8 gap-y-2 text-sm">
              <p className="text-stone-700">{t('shopkeeper:dashboard.ratingAverage')}: <strong className="text-stone-950">{ratingSummary?.average_rating ?? '—'}</strong></p>
              <p className="text-stone-700">{t('shopkeeper:dashboard.ratingCount', { count: formatNumber(ratingSummary?.rating_count || 0, lang) })}</p>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function QueueFilter({ label, value, active, onClick }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick} className={`min-h-12 min-w-0 rounded-lg border px-1 py-1.5 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 focus-visible:ring-offset-2 ${active ? 'border-emerald-800 bg-emerald-800 text-white' : 'border-stone-300 bg-white text-stone-900 hover:border-emerald-700 hover:bg-emerald-50'}`}>
      <span className="block truncate text-xs font-semibold leading-4 sm:text-sm">{label}</span>
      <span className="block text-base font-bold leading-5 tabular-nums">{value}</span>
    </button>
  );
}

function ShopkeeperHistoryList({ orders, t, lang }) {
  return <ul className="divide-y divide-stone-100 rounded-lg border border-stone-200 px-3">
    {orders.map((order) => <li key={order.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
      <div className="min-w-0">
        <p className="font-bold text-stone-950">{formatOrderToken(order) || t('orders:student.tokenPending')}{isPreviousTokenBusinessDate(order) && <span className="ml-2 font-medium text-stone-600">· {formatOrderBusinessDate(order, lang)}</span>}</p>
        <p className="text-stone-600">{t(`orders:status.${order.status}`)} · {formatDateTimeIST(order.placed_at, lang)}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {order.payment_status !== 'PAID' && <span className="rounded-full bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-900">{t(`orders:paymentStatus.${order.payment_status}`)}</span>}
        <span className="font-bold text-stone-900">{formatCurrencyPaise(order.total_paise, lang)}</span>
      </div>
    </li>)}
  </ul>;
}

function StaffTrainingGuide({ t, onDismiss }) {
  const steps = [
    ['1', t('shopkeeper:training.stepNew')],
    ['2', t('shopkeeper:training.stepPrepare')],
    ['3', t('shopkeeper:training.stepReady')],
    ['4', t('shopkeeper:training.stepPickup')]
  ];
  return (
    <section className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 sm:p-5" aria-labelledby="shopkeeper-training-title">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 id="shopkeeper-training-title" className="text-lg font-bold text-emerald-950">{t('shopkeeper:training.title')}</h2><p className="mt-1 text-sm leading-6 text-emerald-900">{t('shopkeeper:training.description')}</p></div><button type="button" onClick={onDismiss} className="min-h-11 rounded-lg border border-emerald-800 bg-white px-4 py-2 text-sm font-bold text-emerald-950 hover:bg-emerald-100">{t('shopkeeper:training.skip')}</button></div>
      <ol className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">{steps.map(([number, label]) => <li key={number} className="flex items-center gap-3 rounded-lg bg-white p-3 text-sm font-semibold text-stone-900"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-800 text-base font-extrabold text-white">{number}</span><span>{label}</span></li>)}</ol>
    </section>
  );
}

export function ShopkeeperOrdersTab({ statusKey }) {
  const { t, i18n } = useTranslation(['shopkeeper', 'orders', 'common']);
  const { profile } = useAuth();
  const { orders = [], loadingOrders, reloadOrders } = useOutletContext();
  const [busyId, setBusyId] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  const isShopkeeper = profile?.role === ROLES.SHOPKEEPER;
  const filteredOrders = useMemo(() => {
    if (statusKey === 'new') return orders.filter((o) => o.status === 'NEW');
    if (statusKey === 'preparing') {
      return orders.filter((o) => o.status === 'ACCEPTED' || o.status === 'PREPARING');
    }
    if (statusKey === 'ready') return orders.filter((o) => o.status === 'READY_FOR_PICKUP');
    if (statusKey === 'completed') return orders.filter((o) => o.status === 'COMPLETED');
    return orders;
  }, [orders, statusKey]);

  const titles = {
    new: t('shopkeeper:nav.newOrders'),
    preparing: t('shopkeeper:nav.preparing'),
    ready: t('shopkeeper:nav.ready'),
    completed: t('shopkeeper:nav.completed')
  };

  const empties = {
    new: t('shopkeeper:dashboard.emptyNew'),
    preparing: t('shopkeeper:dashboard.emptyPreparing'),
    ready: t('shopkeeper:dashboard.emptyReady'),
    completed: t('shopkeeper:dashboard.emptyCompleted')
  };

  async function runAction(orderId, fn) {
    setErrorMsg('');
    setBusyId(orderId);
    const { error } = await fn();
    setBusyId(null);
    if (error) {
      setErrorMsg(t('shopkeeper:dashboard.actionFailed'));
      return;
    }
    await reloadOrders?.();
  }

  async function handleReject(order) {
    const reason = window.prompt(t('orders:shopkeeper.rejectPrompt'));
    if (!reason || reason.trim().length < 2) return;
    if (!window.confirm(t('orders:shopkeeper.rejectConfirm'))) return;
    await runAction(order.id, () => rejectOrder(order.id, reason.trim()));
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-xl font-bold text-slate-900">{titles[statusKey]}</h2>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          {errorMsg}
        </div>
      )}

      {loadingOrders ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          {t('common:loading')}
        </div>
      ) : filteredOrders.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          {empties[statusKey]}
        </div>
      ) : (
        <div className="space-y-4">
          {filteredOrders.map((order) => (
            <article
              key={order.id}
              className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-2xl font-extrabold text-slate-950">{formatOrderToken(order) || t('orders:student.tokenPending')}</h3>
                  {isPreviousTokenBusinessDate(order) && <span className="inline-flex rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-950">{t('shopkeeper:dashboard.previousDayOrder')}</span>}
                  <p className="text-sm text-slate-700">
                    {t('orders:shopkeeper.customer')}:{' '}
                    <span className="font-semibold">{order.customer_name_snapshot || 'Student'}</span>
                  </p>
                  <p className="text-xs text-slate-500">
                    {formatDateTimeIST(order.placed_at, i18n.language)}
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  <span className="rounded-full bg-blue-100 px-3 py-1 text-xs font-bold text-blue-900">
                    {t(`orders:status.${order.status}`)}
                  </span>
                  <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800">
                    {t(`orders:paymentStatus.${order.payment_status}`)}
                  </span>
                </div>
              </div>

              <ul className="divide-y divide-slate-100 rounded-lg bg-slate-50 px-3 py-2 text-sm">
                {(order.order_items || []).map((item) => (
                  <li key={item.id} className="flex justify-between py-1">
                    <span className="font-medium">
                      {getLocalizedText(item, 'name_snapshot_en', 'name_snapshot_hi', i18n.language)} × {item.quantity}
                    </span>
                    <span className="font-semibold">
                      {formatCurrencyPaise(item.line_total_paise, i18n.language)}
                    </span>
                  </li>
                ))}
              </ul>

              {order.special_instructions && (
                <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
                  {t('orders:shopkeeper.instructions')}: {order.special_instructions}
                </p>
              )}

              <div className="flex items-center justify-between text-base font-bold text-slate-900">
                <span>{t('orders:cart.totalPayable')}</span>
                <span>{formatCurrencyPaise(order.total_paise, i18n.language)}</span>
              </div>

              <div className="flex flex-wrap gap-3 pt-1">
                {order.status === 'NEW' && isShopkeeper && (
                  <>
                    <button
                      type="button"
                      disabled={busyId === order.id}
                      onClick={() => runAction(order.id, () => acceptOrder(order.id))}
                      className="min-h-14 flex-1 rounded-xl bg-emerald-700 px-5 py-3 text-base font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                    >
                      {t('orders:shopkeeper.acceptBtn')}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === order.id}
                      onClick={() => handleReject(order)}
                      className="min-h-14 rounded-xl bg-red-600 px-5 py-3 text-base font-bold text-white hover:bg-red-700 disabled:opacity-50"
                    >
                      {t('orders:shopkeeper.rejectBtn')}
                    </button>
                  </>
                )}

                {order.status === 'ACCEPTED' && (
                  <>
                    <button
                      type="button"
                      disabled={busyId === order.id}
                      onClick={() => runAction(order.id, () => markOrderPreparing(order.id))}
                      className="min-h-14 flex-1 rounded-xl bg-amber-600 px-5 py-3 text-base font-bold text-white hover:bg-amber-700 disabled:opacity-50"
                    >
                      {t('orders:shopkeeper.markPreparingBtn')}
                    </button>
                    {isShopkeeper && (
                      <button
                        type="button"
                        disabled={busyId === order.id}
                        onClick={() => handleReject(order)}
                        className="min-h-14 rounded-xl border border-red-300 px-5 py-3 text-sm font-bold text-red-700 hover:bg-red-50"
                      >
                        {t('orders:shopkeeper.rejectBtn')}
                      </button>
                    )}
                  </>
                )}

                {order.status === 'PREPARING' && (
                  <button
                    type="button"
                    disabled={busyId === order.id}
                    onClick={() => runAction(order.id, () => markOrderReady(order.id))}
                    className="min-h-14 w-full rounded-xl bg-blue-700 px-5 py-3 text-base font-bold text-white hover:bg-blue-800 disabled:opacity-50"
                  >
                    {t('orders:shopkeeper.markReadyBtn')}
                  </button>
                )}

                {order.payment_status === 'REFUND_ELIGIBLE' && isShopkeeper && (
                  <button
                    type="button"
                    disabled={busyId === order.id}
                    onClick={() => runAction(order.id, () => initiateOrderRefund(order.id))}
                    className="min-h-12 rounded-xl border border-amber-400 bg-amber-50 px-4 py-2 text-sm font-bold text-amber-900 hover:bg-amber-100"
                  >
                    {t('orders:shopkeeper.initiateRefundBtn')}
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

export function ShopkeeperSummaryPage() {
  const { t, i18n } = useTranslation(['orders', 'shopkeeper', 'common']);
  const { activeAssignment, orders = [] } = useOutletContext();
  const { profile } = useAuth();
  const [surplus, setSurplus] = useState(null);
  const shopId = activeAssignment?.shop_id;
  const lang = i18n.language;

  const todayIst = useMemo(
    () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()),
    []
  );
  const [dateStr, setDateStr] = useState(todayIst);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [searchNum, setSearchNum] = useState('');
  const [summary, setSummary] = useState(null);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryError, setSummaryError] = useState(false);

  const loadSummary = useCallback(async () => {
    if (!shopId) {
      setSummary(null);
      setSummaryLoading(false);
      return;
    }
    setSummaryLoading(true);
    setSummaryError(false);
    try {
      const { data, error } = await fetchDailySummary(shopId, dateStr);
      if (error) throw error;
      setSummary(data || null);
    } catch {
      setSummary(null);
      setSummaryError(true);
    } finally {
      setSummaryLoading(false);
    }
  }, [dateStr, shopId]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary, orders.length]);

  useEffect(() => {
    if (!shopId || profile?.role !== ROLES.SHOPKEEPER) return;
    let active = true;
    fetchShopSurplusOffers(shopId).then(({ data, error }) => {
      if (active) setSurplus({ shopId, offers: error ? null : data });
    });
    return () => { active = false; };
  }, [orders, profile?.role, shopId]);

  const historyOrders = useMemo(() => {
    const q = searchNum.trim().toLowerCase();
    return orders.filter((o) => {
      if (statusFilter !== 'ALL' && o.status !== statusFilter) return false;
      if (q && !String(o.order_number || '').toLowerCase().includes(q) && !String(formatOrderToken(o) || '').toLowerCase().includes(q)) return false;
      const oDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
        new Date(o.placed_at)
      );
      return oDate === dateStr;
    });
  }, [dateStr, orders, searchNum, statusFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-xl font-bold text-stone-950">{t('shopkeeper:nav.sales')}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={dateStr}
            onChange={(e) => setDateStr(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
      </div>

      {summaryLoading && <p role="status" className="rounded-xl border border-stone-200 bg-white p-5 text-sm font-medium text-stone-700">{t('common:loading')}</p>}
      {summaryError && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-5 text-sm font-semibold text-red-900">{t('shopkeeper:dashboard.salesLoadError')} <button type="button" onClick={loadSummary} className="ml-2 min-h-11 rounded-lg border border-red-300 px-3 py-2 font-bold hover:bg-red-100">{t('common:retry')}</button></div>}
      {!summaryLoading && !summaryError && !summary && <p role="status" className="rounded-xl border border-stone-200 bg-white p-5 text-sm font-medium text-stone-700">{t('shopkeeper:dashboard.salesEmpty')}</p>}

      {!summaryLoading && summary && (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          <SummaryStat label={t('orders:summary.totalOrders')} value={formatNumber(summary.total_orders, lang)} />
          <SummaryStat label={t('orders:summary.completedOrders')} value={formatNumber(summary.completed_orders, lang)} />
          <SummaryStat label={t('orders:summary.rejectedCancelled')} value={formatNumber(summary.rejected_cancelled_orders, lang)} />
          <SummaryStat label={t('orders:summary.grossValue')} value={formatCurrencyPaise(summary.gross_order_value_paise, lang)} />
          <SummaryStat label={t('orders:summary.refundAmount')} value={formatCurrencyPaise(summary.refund_amount_paise, lang)} />
          <SummaryStat label={t('orders:summary.refundPending')} value={formatCurrencyPaise(summary.refund_pending_paise, lang)} />
          <SummaryStat
            label={t('orders:summary.netCollected')}
            value={formatCurrencyPaise(summary.net_collected_paise, lang)}
            highlight
          />
        </div>
      )}

      {surplus && surplus.shopId === shopId && (
        <section className="rounded-xl border border-stone-200 bg-white p-4">
          <h3 className="font-bold text-stone-950">{t('shopkeeper:surplusSales.title')}</h3>
          {!surplus.offers ? <p className="mt-1 text-sm">{t('shopkeeper:surplusSales.unavailable')}</p> : (
            <p className="mt-1 text-sm">{t('shopkeeper:surplusSales.units', {
              count: surplus.offers.reduce((total, offer) => total + Number(offer.sold_quantity || 0), 0)
            })}</p>
          )}
        </section>
      )}

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-bold text-slate-900">{t('orders:shopkeeper.historyTab')}</h3>
          <div className="flex flex-wrap gap-2">
            <input
              type="search"
              placeholder={t('orders:shopkeeper.filterSearch')}
              value={searchNum}
              onChange={(e) => setSearchNum(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            >
              <option value="ALL">{t('orders:shopkeeper.filterStatus')}</option>
              {['NEW', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'COMPLETED', 'REJECTED', 'CANCELLED'].map((st) => (
                <option key={st} value={st}>
                  {t(`orders:status.${st}`)}
                </option>
              ))}
            </select>
          </div>
        </div>

        {historyOrders.length === 0 ? (
          <p className="text-sm text-slate-500">{t('shopkeeper:dashboard.emptyCompleted')}</p>
        ) : (
          <div className="divide-y divide-slate-200">
            {historyOrders.map((o) => (
              <div key={o.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <div>
                  <p className="font-bold text-slate-950">{formatOrderToken(o) || t('orders:student.tokenPending')}</p>
                  {isPreviousTokenBusinessDate(o) && <p className="text-xs font-semibold text-amber-900">{t('shopkeeper:dashboard.previousDayOrder')}</p>}
                  <p className="text-xs text-slate-600">
                    {o.customer_name_snapshot} • {formatDateTimeIST(o.placed_at, lang)}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold">
                    {t(`orders:status.${o.status}`)}
                  </span>
                  <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                    {t(`orders:paymentStatus.${o.payment_status}`)}
                  </span>
                  <span className="font-bold text-slate-900">
                    {formatCurrencyPaise(o.total_paise, lang)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function SummaryStat({ label, value, highlight = false }) {
  return (
    <div
      className={`rounded-xl border p-4 ${
        highlight ? 'border-emerald-300 bg-emerald-50 text-emerald-950' : 'border-slate-200 bg-white'
      }`}
    >
      <p className="text-xs font-medium text-slate-600">{label}</p>
      <p className="mt-2 text-xl font-bold">{value}</p>
    </div>
  );
}

function MetricCard({ to, label, value, accent }) {
  return (
    <Link
      to={to}
      className={`flex flex-col justify-between rounded-xl border p-5 transition-shadow hover:shadow-xs ${accent}`}
    >
      <span className="text-sm font-semibold">{label}</span>
      <span className="mt-3 text-3xl font-bold">{value}</span>
    </Link>
  );
}
