import PreparationChecklist from './PreparationChecklist.jsx';
import RejectOrderDialog from './RejectOrderDialog.jsx';
import PreparationCountdown from '../../components/common/PreparationCountdown.jsx';
import { canCollectOrder } from '../../lib/preparation.js';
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
  getActivePaidOrders,
  getHumanWaitTime,
  getManualReadinessAt,
  isReadinessTooEarly,
  MANUAL_READINESS_DELAY_MS,
  getKitchenPrepSummary,
  getQueueEnteredAt,
  getDashboardOrderExpiry,
  isPreparationOverdue,
  mergeOrdersWithRecovery,
  retainFocusedOrderPosition,
  reconcileRecoveryOrders,
  sortOperationalOrders
} from '../../lib/shopkeeperOperations.js';
import { formatOrderToken, isPreviousTokenBusinessDate } from '../../lib/orderToken.js';
const ShopkeeperQrScanPage = lazy(() => import('./ShopkeeperQrScanPage.jsx'));
import {
  acceptOrder,
  fetchDailySummary,
  fetchShopRatingSummary,
  initiateOrderRefund,
  markOrderReady,
  rejectOrder
} from '../../services/orderService.js';

export function ShopkeeperDashboardHome() {
  const { t, i18n } = useTranslation(['shopkeeper', 'orders', 'common', 'feedback']);
  const {
    orders = [], loadingOrders, activeAssignment, reloadOrders, isOnline, realtimeConnected,
    ordersError, voiceEnabled, speakOrder
  } = useOutletContext();
  const { profile } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedFilter = searchParams.get('status');
  const filter = requestedFilter === 'EXISTING' ? 'EXISTING' : 'ALL';
  const [busyIds, setBusyIds] = useState(() => new Set());
  const actionGuardRef = useRef(createOrderActionGuard());
  const [recoveryOrders, setRecoveryOrders] = useState({});
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [scanningOrder, setScanningOrder] = useState(null);
  const [rejectingOrder, setRejectingOrder] = useState(null);
  const [scannerBusy, setScannerBusy] = useState(false);
  const [clock, setClock] = useState(Date.now());
  const [localReadyAt, setLocalReadyAt] = useState({});
  const [ratingSummary, setRatingSummary] = useState(null);
  const [ratingLoadError, setRatingLoadError] = useState(false);
  const [showTraining, setShowTraining] = useState(false);
  const [focusedOrderId, setFocusedOrderId] = useState(null);
  const visibleOrderIdsRef = useRef([]);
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
  useEffect(() => {
    const nextUpdate = displayedOrders.reduce((next, order) => {
      const expiry = getDashboardOrderExpiry(order);
      if (!(expiry > clock)) return next;
      const readiness = localReadyAt[order.id] ?? getManualReadinessAt(order);
      return Math.min(next, expiry, readiness > clock ? readiness : Infinity);
    }, Infinity);
    const refreshClock = () => setClock(Date.now());
    const timer = window.setTimeout(refreshClock, Math.min(60_000, Math.max(0, nextUpdate - Date.now())));
    document.addEventListener('visibilitychange', refreshClock);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', refreshClock);
    };
  }, [clock, displayedOrders, localReadyAt]);

  const recentOrders = useMemo(() => displayedOrders.filter((order) => getDashboardOrderExpiry(order) > clock), [clock, displayedOrders]);
  const activeOrders = useMemo(() => getActivePaidOrders(recentOrders), [recentOrders]);
  const existingOrders = useMemo(() => getActivePaidOrders(activeOrders, 'PREPARING'), [activeOrders]);
  const visibleOrders = useMemo(() => {
    const active = sortOperationalOrders(filter === 'EXISTING' ? existingOrders : activeOrders);
    const activeIds = new Set(active.map((order) => order.id));
    const sorted = filter === 'EXISTING' ? active : [
      ...active, ...recentOrders.filter((order) => !activeIds.has(order.id))
    ];
    const ordered = retainFocusedOrderPosition(sorted, visibleOrderIdsRef.current, focusedOrderId);
    visibleOrderIdsRef.current = ordered.map((order) => order.id);
    return ordered;
  }, [activeOrders, existingOrders, recentOrders, filter, focusedOrderId]);
  const kitchenPrepSummary = useMemo(() => getKitchenPrepSummary(activeOrders, lang), [activeOrders, lang]);
  const refundOrders = useMemo(() => orders.filter((order) => order.payment_status === 'REFUND_ELIGIBLE'), [orders]);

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
        if (existingOrder?.status === 'NEW' && returnedOrder.status === 'PREPARING') {
          // Anchor the button to this device's acknowledgement of server acceptance.
          const unlockAt = Date.now() + MANUAL_READINESS_DELAY_MS;
          setLocalReadyAt((current) => ({ ...current, [orderId]: unlockAt }));
        }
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
        setErrorMessage(t(isReadinessTooEarly(actionError)
          ? 'shopkeeper:actions.manualReadinessDelay'
          : 'shopkeeper:dashboard.actionFailed'));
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

  const selectAuthorizedRole = profile?.role === ROLES.SHOPKEEPER || profile?.role === ROLES.KITCHEN_STAFF;

  return (
    <div className="space-y-5">
      {showTraining && <StaffTrainingGuide t={t} onDismiss={dismissTraining} />}

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-stone-950">{t('shopkeeper:dashboard.allOrders')}</h1>
          <p className="mt-1 text-sm leading-6 text-stone-600">{getLocalizedText(activeAssignment?.shops, 'name_en', 'name_hi', lang) || t('shopkeeper:dashboard.noAssignedShop')}</p>
        </div>
        <Link to="/shopkeeper/scan" className="hidden min-h-12 items-center justify-center gap-2 rounded-lg bg-emerald-800 px-5 py-3 text-base lg:inline-flex font-bold text-white hover:bg-emerald-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 focus-visible:ring-offset-2">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4"/><path d="M8 8h2v2H8zM14 8h2v2h-2zM8 14h2v2H8zM14 14h2v2h-2z"/></svg>
          {t('shopkeeper:nav.scanQr')}
        </Link>
      </div>

      <div role="status" className={`flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border px-4 py-3 text-sm font-semibold ${realtimeConnected && isOnline && !ordersError ? 'border-emerald-200 bg-emerald-50 text-emerald-950' : 'border-amber-300 bg-amber-50 text-amber-950'}`}>
        <span className={`h-2.5 w-2.5 rounded-full ${realtimeConnected && isOnline && !ordersError ? 'bg-emerald-600' : 'bg-amber-600'}`} aria-hidden="true" />
        <span>{!isOnline ? t('shopkeeper:dashboard.connectionOffline') : realtimeConnected && !ordersError ? t('shopkeeper:dashboard.connectionLive') : t('shopkeeper:dashboard.connectionReconnecting')}</span>
        {!isOnline && <span className="font-medium">{t('shopkeeper:dashboard.offlineOrderActions')}</span>}
        {ordersError && <span className="font-medium">{t('shopkeeper:dashboard.ordersLoadError')}</span>}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <QueueFilter label={t('shopkeeper:dashboard.allOrders')} value={loadingOrders ? '…' : formatNumber(recentOrders.length, lang)} active={filter === 'ALL'} onClick={() => selectFilter('ALL')} />
        <QueueFilter label={t('shopkeeper:dashboard.existingOrders')} value={loadingOrders ? '…' : formatNumber(existingOrders.length, lang)} active={filter === 'EXISTING'} onClick={() => selectFilter('EXISTING')} />
      </div>

      {kitchenPrepSummary.length > 0 && (
        <details className="rounded-xl border border-stone-200 bg-white p-4 sm:p-5">
          <summary className="text-lg font-bold text-stone-950">{t('shopkeeper:dashboard.prepSummary')}</summary>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{kitchenPrepSummary.map((item) => <li key={item.key} className="flex items-center justify-between gap-3 rounded-lg bg-stone-50 px-3 py-2.5"><span className="break-words font-semibold text-stone-900">{item.name}</span><span className="shrink-0 rounded-md bg-white px-2.5 py-1 text-lg font-extrabold text-stone-950">{formatNumber(item.quantity, lang)}</span></li>)}</ul>
        </details>
      )}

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
          <h2 className="text-lg font-bold text-stone-950">{t(filter === 'EXISTING' ? 'shopkeeper:dashboard.emptyExisting' : 'shopkeeper:dashboard.emptyAllOrders')}</h2>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2" aria-live="polite" aria-relevant="additions text">
          {visibleOrders.map((order) => {
            const overdue = order.preparation_due_at && order.status === 'PREPARING'
              ? Date.parse(order.preparation_due_at) <= clock
              : isPreparationOverdue(order, clock);
            const paid = order.payment_status === 'PAID';
            const ready = order.status === 'READY_FOR_PICKUP';
            const unlockAt = localReadyAt[order.id] ?? getManualReadinessAt(order);
            const canMarkReady = isOnline && profile?.role === ROLES.SHOPKEEPER && unlockAt <= clock;
            const statusLabel = t(`orders:status.${order.status}`);
            const elapsed = getHumanWaitTime(order, clock);
            const waitingText = elapsed.unit === 'justNow' || elapsed.unit === 'yesterday' || elapsed.unit === 'unknown'
              ? t(`shopkeeper:dashboard.wait.${elapsed.unit}`)
              : t(`shopkeeper:dashboard.wait.${elapsed.unit}`, { count: formatNumber(elapsed.count, lang) });
            const busy = busyIds.has(order.id);
            return (
              <article key={order.id} onFocusCapture={() => setFocusedOrderId(order.id)} onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocusedOrderId(null); }} className={`flex min-w-0 flex-col rounded-xl border bg-white p-4 shadow-xs sm:p-5 ${overdue ? 'border-amber-400 ring-1 ring-amber-200' : order.status === 'NEW' ? 'border-emerald-300' : 'border-stone-200'}`}>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="min-w-0 break-words text-2xl font-extrabold text-stone-950">{formatOrderToken(order) || t('orders:student.tokenPending')}</h2>
                  <span className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-bold ${paid ? 'bg-emerald-100 text-emerald-950' : 'bg-stone-100 text-stone-900'}`}>
                    {t(paid ? 'shopkeeper:dashboard.paymentPaid' : `orders:paymentStatus.${order.payment_status}`)}
                  </span>
                </div>
                <p className="mt-1 text-sm text-stone-700">{t('shopkeeper:dashboard.arrivedAt')}: <span className="font-semibold">{formatDateTimeIST(getQueueEnteredAt(order), lang)}</span></p>
                <p className={`mt-1 text-sm font-semibold ${overdue ? 'text-amber-900' : 'text-stone-700'}`}>
                  {t('shopkeeper:dashboard.waitingTime', { wait: waitingText })}
                  {overdue && <span className="ml-2 inline-flex rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-950">{t('shopkeeper:dashboard.longWait')}</span>}
                </p>
                {order.status !== 'READY_FOR_PICKUP' && (
                  <span className="mt-2 self-start rounded-full bg-stone-100 px-3 py-1.5 text-xs font-bold text-stone-900">{statusLabel}</span>
                )}

                {filter === 'EXISTING' ? (
                  <PreparationChecklist key={`${profile?.id}:${order.id}`} order={order} staffId={profile?.id} />
                ) : (
                  <ul className="mt-4 flex-1 divide-y divide-stone-200 rounded-lg bg-stone-50 px-3 py-1 text-base">
                    {(order.order_items || []).map((item) => (
                      <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                        <span className="min-w-0 break-words font-semibold text-stone-900"><span className="mr-2 inline-flex min-h-8 min-w-8 items-center justify-center rounded-md bg-white px-2 text-base font-extrabold text-stone-950">{formatNumber(item.quantity, lang)}×</span>{getLocalizedText(item, 'name_snapshot_en', 'name_snapshot_hi', lang)}</span>
                        <span className="shrink-0 font-semibold text-stone-800">{formatCurrencyPaise(item.line_total_paise, lang)}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {order.special_instructions && (
                  <p className="mt-3 break-words rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm font-medium leading-6 text-amber-950">
                    <span className="font-bold">{t('orders:shopkeeper.instructions')}:</span> {order.special_instructions}
                  </p>
                )}

                <div className="mt-3 flex items-center justify-between gap-3 border-t border-stone-200 pt-3 text-base font-bold text-stone-950">
                  <span>{t(paid ? 'shopkeeper:dashboard.totalPaid' : 'orders:tracker.total')}</span>
                  <span>{formatCurrencyPaise(order.total_paise, lang)}</span>
                </div>

                <PreparationCountdown order={order} />
                <div className="mt-4 flex flex-wrap gap-3 empty:hidden">
                  {paid && order.status === 'NEW' && (
                    <button type="button" disabled={!isOnline || busy || !selectAuthorizedRole} onClick={() => runAction(order.id, () => acceptOrder(order.id))} className="min-h-14 flex-1 rounded-xl bg-emerald-800 px-5 py-3 text-base font-bold text-white hover:bg-emerald-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50">
                      {busy ? t('common:saving') : t('orders:shopkeeper.acceptBtn')}
                    </button>
                  )}
                  {paid && ['NEW', 'ACCEPTED'].includes(order.status) && selectAuthorizedRole && (
                    <button type="button" disabled={!isOnline || busy} onClick={() => setRejectingOrder(order)} className="min-h-14 rounded-xl border border-red-300 px-5 py-3 text-sm font-bold text-red-800 hover:bg-red-50 disabled:opacity-50">
                      {t('orders:shopkeeper.rejectBtn')}
                    </button>
                  )}
                  {paid && order.status === 'NEW' && voiceEnabled && (
                    <button type="button" onClick={() => speakOrder?.(order)} className="min-h-14 rounded-xl border border-stone-300 px-4 py-3 text-sm font-bold text-stone-800 hover:bg-stone-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700" aria-label={t('shopkeeper:actions.replayAnnouncement')}>
                      {t('shopkeeper:actions.replayAnnouncement')}
                    </button>
                  )}
                </div>
                {canCollectOrder(order) && (
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button type="button" disabled={!isOnline} onClick={() => setScanningOrder(order)} className="min-h-14 min-w-0 break-words rounded-xl bg-stone-950 px-2 py-2 text-sm font-bold text-white hover:bg-stone-800 disabled:opacity-50 sm:px-4">
                      {t('shopkeeper:actions.scanOrderQr')}
                    </button>
                    {ready ? (
                      <span className="flex min-h-14 min-w-0 items-center justify-center break-words rounded-xl border border-emerald-200 bg-emerald-100 px-2 py-2 text-center text-sm font-bold text-emerald-900 sm:px-4">
                        {t('shopkeeper:actions.readyToCollect')}
                      </span>
                    ) : (
                      <button type="button" disabled={!canMarkReady || busy}
                        title={t('shopkeeper:actions.manualReadinessDelay')}
                        onClick={() => runAction(order.id, () => markOrderReady(order.id))}
                        className="min-h-14 min-w-0 break-words rounded-xl bg-emerald-800 px-2 py-2 text-sm font-bold text-white hover:bg-emerald-900 disabled:bg-stone-100 disabled:text-stone-600 sm:px-4">
                        {busy ? t('common:saving') : t('shopkeeper:actions.readyToCollect')}
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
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

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-200 bg-white p-4">
        <p className="text-sm font-medium text-stone-700">{t('shopkeeper:dashboard.historyPrompt')}</p>
        <Link to="/shopkeeper/summary" className="inline-flex min-h-11 items-center rounded-lg border border-stone-300 px-4 py-2 text-sm font-bold text-stone-800 hover:bg-stone-50">{t('shopkeeper:nav.summary')}</Link>
      </div>

      {rejectingOrder && (
        <RejectOrderDialog key={rejectingOrder.id} order={rejectingOrder} isOnline={isOnline}
          onCancel={() => setRejectingOrder(null)}
          onConfirm={(reason, itemIds) => runAction(rejectingOrder.id, () => rejectOrder(rejectingOrder.id, reason, itemIds))} />
      )}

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
    <button type="button" aria-pressed={active} onClick={onClick} className={`min-h-24 rounded-xl border p-4 text-left transition-colors ${active ? 'border-emerald-800 bg-emerald-800 text-white' : 'border-stone-200 bg-white text-stone-900 hover:border-stone-400'}`}>
      <span className="block text-sm font-semibold leading-5">{label}</span>
      <span className="mt-2 block text-2xl font-bold">{value}</span>
    </button>
  );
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

export function ShopkeeperOrdersTab() {
  const { t, i18n } = useTranslation(['shopkeeper', 'orders', 'common']);
  const { profile } = useAuth();
  const { orders = [], loadingOrders, reloadOrders } = useOutletContext();
  const [busyId, setBusyId] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  const isShopkeeper = profile?.role === ROLES.SHOPKEEPER;
  const filteredOrders = orders.filter((order) => order.status === 'COMPLETED');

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

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-xl font-bold text-slate-900">{t('shopkeeper:nav.completed')}</h2>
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
          {t('shopkeeper:dashboard.emptyCompleted')}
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
