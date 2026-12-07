import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { ROLES } from '../../lib/roles.js';
import { formatCurrencyPaise, formatDateTimeIST, formatNumber } from '../../i18n/formatters.js';
import { getLocalizedText } from '../../i18n/localizedContent.js';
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
  const { orders = [], loadingOrders, activeAssignment } = useOutletContext();
  const { profile } = useAuth();
  const [ratingSummary, setRatingSummary] = useState(null);
  const [ratingLoadError, setRatingLoadError] = useState(false);
  const lang = i18n.language;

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

  const counts = useMemo(() => {
    const res = { NEW: 0, ACCEPTED: 0, PREPARING: 0, READY_FOR_PICKUP: 0, COMPLETED: 0 };
    for (const o of orders) {
      if (o.status in res) res[o.status] += 1;
    }
    return res;
  }, [orders]);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <MetricCard
          to="/shopkeeper/orders/new"
          label={t('shopkeeper:dashboard.newCount')}
          value={loadingOrders ? '...' : formatNumber(counts.NEW, lang)}
          accent="border-emerald-200 bg-emerald-50 text-emerald-900"
        />
        <MetricCard
          to="/shopkeeper/orders/preparing"
          label={`${t('shopkeeper:dashboard.preparingCount')} (+${formatNumber(counts.ACCEPTED, lang)})`}
          value={loadingOrders ? '...' : formatNumber(counts.ACCEPTED + counts.PREPARING, lang)}
          accent="border-amber-200 bg-amber-50 text-amber-900"
        />
        <MetricCard
          to="/shopkeeper/orders/ready"
          label={t('shopkeeper:dashboard.readyCount')}
          value={loadingOrders ? '...' : formatNumber(counts.READY_FOR_PICKUP, lang)}
          accent="border-blue-200 bg-blue-50 text-blue-900"
        />
        <MetricCard
          to="/shopkeeper/summary"
          label={t('shopkeeper:dashboard.completedToday')}
          value={loadingOrders ? '...' : formatNumber(counts.COMPLETED, lang)}
          accent="border-slate-200 bg-white text-slate-900"
        />
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-base font-bold text-slate-900">
          {t('shopkeeper:dashboard.quickShortcuts')}
        </h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Link
            to="/shopkeeper/scan"
            className="flex min-h-16 items-center justify-center rounded-xl bg-blue-700 px-6 py-4 text-base font-bold text-white hover:bg-blue-800"
          >
            {t('shopkeeper:actions.openScanner')}
          </Link>
          <Link
            to="/shopkeeper/menu"
            className="flex min-h-16 items-center justify-center rounded-xl border-2 border-slate-300 bg-white px-6 py-4 text-base font-bold text-slate-900 hover:bg-slate-100"
          >
            {t('shopkeeper:actions.manageAvailability')}
          </Link>
        </div>
      </section>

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
                  <h3 className="text-lg font-bold text-slate-900">#{order.order_number}</h3>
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

  const loadSummary = useCallback(async () => {
    if (!shopId) return;
    const { data } = await fetchDailySummary(shopId, dateStr);
    if (data) setSummary(data);
  }, [dateStr, shopId]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary, orders.length]);

  const historyOrders = useMemo(() => {
    const q = searchNum.trim().toLowerCase();
    return orders.filter((o) => {
      if (statusFilter !== 'ALL' && o.status !== statusFilter) return false;
      if (q && !o.order_number.toLowerCase().includes(q)) return false;
      const oDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
        new Date(o.placed_at)
      );
      return oDate === dateStr;
    });
  }, [dateStr, orders, searchNum, statusFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-xl font-bold text-slate-900">{t('orders:summary.title')}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={dateStr}
            onChange={(e) => setDateStr(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
      </div>

      {summary && (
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
                  <p className="font-bold text-slate-900">#{o.order_number}</p>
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
