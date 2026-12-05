import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { QRCodeSVG } from 'qrcode.react';
import { supabase } from '../../lib/supabase.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { useCart } from '../../contexts/CartContext.jsx';
import { formatCurrencyPaise, formatDateTimeIST } from '../../i18n/formatters.js';
import { fetchStudentMenu, subscribeToMenuUpdates } from '../../services/menuService.js';
import { fetchOrderQrToken } from '../../services/qrService.js';
import {
  cancelStudentOrder,
  fetchStudentOrders,
  initiateCheckoutAndPay,
  subscribeToOrdersRealtime,
  verifyOrderPayment
} from '../../services/orderService.js';

export function StudentMenuPage() {
  const { t, i18n } = useTranslation(['student', 'menu', 'orders', 'common']);
  const { addItem } = useCart();
  const [shops, setShops] = useState([]);
  const [categories, setCategories] = useState([]);
  const [items, setItems] = useState([]);
  const [selectedShopId, setSelectedShopId] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [addedItemId, setAddedItemId] = useState(null);
  const [loading, setLoading] = useState(true);

  const loadMenu = useCallback(async () => {
    const res = await fetchStudentMenu();
    setShops(res.shops);
    setCategories(res.categories);
    setItems(res.items);
    setSelectedShopId((prev) => prev || res.shops[0]?.id || '');
    setLoading(false);
  }, []);

  useEffect(() => {
    loadMenu();
    return subscribeToMenuUpdates('student-menu-live', null, loadMenu);
  }, [loadMenu]);

  const isHi = i18n.language === 'hi';

  const visibleCategories = useMemo(
    () => categories.filter((c) => !selectedShopId || c.shop_id === selectedShopId),
    [categories, selectedShopId]
  );

  const activeCategoryIds = useMemo(
    () => new Set(visibleCategories.map((c) => c.id)),
    [visibleCategories]
  );

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (selectedShopId && item.shop_id !== selectedShopId) return false;
      if (item.category_id && !activeCategoryIds.has(item.category_id)) return false;
      if (selectedCategoryId !== 'ALL' && item.category_id !== selectedCategoryId) return false;
      if (!q) return true;
      return (
        item.name_en.toLowerCase().includes(q) ||
        item.name_hi.toLowerCase().includes(q) ||
        (item.description_en || '').toLowerCase().includes(q) ||
        (item.description_hi || '').toLowerCase().includes(q)
      );
    });
  }, [activeCategoryIds, items, searchQuery, selectedCategoryId, selectedShopId]);

  function handleAddToCart(item) {
    const added = addItem(item, () => window.confirm(t('orders:cart.differentShopConfirm')));
    if (added) {
      setAddedItemId(item.id);
      window.setTimeout(() => setAddedItemId((curr) => (curr === item.id ? null : curr)), 1500);
    }
  }

  return (
    <div className="space-y-6">
      {shops.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-slate-900">{t('student:menu.activeShops')}</h2>
            <div className="flex flex-wrap gap-2">
              {shops.map((shop) => (
                <button
                  key={shop.id}
                  type="button"
                  onClick={() => {
                    setSelectedShopId(shop.id);
                    setSelectedCategoryId('ALL');
                  }}
                  className={`rounded-lg px-3.5 py-2 text-sm font-semibold ${
                    selectedShopId === shop.id
                      ? 'bg-emerald-700 text-white'
                      : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {isHi ? shop.name_hi : shop.name_en}
                </button>
              ))}
            </div>
          </div>
        </section>
      )}

      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setSelectedCategoryId('ALL')}
              className={`min-h-10 rounded-full px-4 py-1.5 text-sm font-semibold ${
                selectedCategoryId === 'ALL'
                  ? 'bg-slate-900 text-white'
                  : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              {t('menu:student.allCategories')}
            </button>
            {visibleCategories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategoryId(cat.id)}
                className={`min-h-10 rounded-full px-4 py-1.5 text-sm font-semibold ${
                  selectedCategoryId === cat.id
                    ? 'bg-emerald-700 text-white'
                    : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                }`}
              >
                {isHi ? cat.name_hi : cat.name_en}
              </button>
            ))}
          </div>

          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('menu:student.searchPlaceholder')}
            className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm sm:w-64"
          />
        </div>

        {loading ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
            {t('common:loading')}
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
            {t('menu:student.noItems')}
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredItems.map((item) => {
              const availableStock = item.inventory
                ? item.inventory.stock_quantity - item.inventory.reserved_quantity
                : 0;
              const isOrderable =
                item.is_available && (!item.track_inventory || availableStock > 0);
              const name = isHi ? item.name_hi : item.name_en;
              const desc = isHi ? item.description_hi : item.description_en;

              return (
                <article
                  key={item.id}
                  className={`flex flex-col justify-between overflow-hidden rounded-xl border bg-white shadow-xs ${
                    isOrderable ? 'border-slate-200' : 'border-slate-200 opacity-75'
                  }`}
                >
                  <div>
                    {item.image_url ? (
                      <img
                        src={item.image_url}
                        alt={name}
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                        className="h-40 w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-32 items-center justify-center bg-slate-100 text-xs font-semibold text-slate-400">
                        {t('common:appName')}
                      </div>
                    )}

                    <div className="p-4">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-base font-bold text-slate-900">{name}</h3>
                        <span className="shrink-0 text-base font-bold text-slate-900">
                          {formatCurrencyPaise(item.price_paise, i18n.language)}
                        </span>
                      </div>
                      {desc && <p className="mt-1.5 text-xs text-slate-600">{desc}</p>}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-4 py-3">
                    <span
                      className={`inline-block rounded-full px-3 py-1 text-xs font-semibold ${
                        isOrderable
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-red-100 text-red-800'
                      }`}
                    >
                      {isOrderable ? t('menu:student.availableTag') : t('menu:student.unavailableTag')}
                    </span>

                    {isOrderable && (
                      <button
                        type="button"
                        onClick={() => handleAddToCart(item)}
                        className="min-h-10 rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-800"
                      >
                        {addedItemId === item.id ? t('orders:cart.addedNotice') : t('orders:cart.addToCart')}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

export function StudentCartPage() {
  const { t, i18n } = useTranslation(['student', 'orders', 'common']);
  const { shopId, items, totals, updateQuantity, removeItem, clearCart } = useCart();
  const [instructions, setInstructions] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const navigate = useNavigate();
  const isHi = i18n.language === 'hi';

  async function handleCheckout() {
    if (!shopId || items.length === 0) return;
    setErrorMsg('');
    setSubmitting(true);

    const { error } = await initiateCheckoutAndPay({
      shopId,
      items,
      specialInstructions: instructions
    });

    setSubmitting(false);

    if (error) {
      setErrorMsg(error.message);
      return;
    }

    clearCart();
    navigate('/student/orders');
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-xl font-bold text-slate-900">{t('student:cart.title')}</h2>
        {items.length > 0 && (
          <button
            type="button"
            onClick={clearCart}
            className="text-xs font-semibold text-red-700 hover:underline"
          >
            {t('orders:cart.clearCart')}
          </button>
        )}
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          {errorMsg}
        </div>
      )}

      {items.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          {t('student:cart.empty')}
        </div>
      ) : (
        <>
          <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
            {items.map((item) => (
              <div key={item.id} className="flex flex-wrap items-center justify-between gap-4 p-4">
                <div>
                  <p className="font-bold text-slate-900">
                    {isHi ? item.name_hi : item.name_en}
                  </p>
                  <p className="text-xs text-slate-600">
                    {formatCurrencyPaise(item.price_paise, i18n.language)}
                  </p>
                </div>

                <div className="flex items-center gap-3">
                  <div className="flex items-center rounded-lg border border-slate-300">
                    <button
                      type="button"
                      onClick={() => updateQuantity(item.id, item.quantity - 1)}
                      className="min-h-10 min-w-10 px-3 text-base font-bold text-slate-700 hover:bg-slate-100"
                    >
                      −
                    </button>
                    <span className="px-3 text-sm font-bold">{item.quantity}</span>
                    <button
                      type="button"
                      onClick={() => updateQuantity(item.id, item.quantity + 1)}
                      className="min-h-10 min-w-10 px-3 text-base font-bold text-slate-700 hover:bg-slate-100"
                    >
                      +
                    </button>
                  </div>

                  <span className="min-w-16 text-right text-sm font-bold text-slate-900">
                    {formatCurrencyPaise(item.price_paise * item.quantity, i18n.language)}
                  </span>

                  <button
                    type="button"
                    onClick={() => removeItem(item.id)}
                    className="text-xs font-semibold text-red-700 hover:underline"
                  >
                    {t('orders:cart.remove')}
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
            <div>
              <label className="block text-sm font-medium text-slate-700">
                {t('orders:cart.instructionsLabel')}
              </label>
              <input
                type="text"
                maxLength={200}
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                placeholder={t('orders:cart.instructionsPlaceholder')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm"
              />
            </div>

            <dl className="space-y-2 border-t border-slate-200 pt-4 text-sm">
              <div className="flex justify-between text-slate-600">
                <dt>{t('orders:cart.subtotal')}</dt>
                <dd>{formatCurrencyPaise(totals.subtotalPaise, i18n.language)}</dd>
              </div>
              <div className="flex justify-between text-slate-600">
                <dt>{t('orders:cart.serviceCharge')}</dt>
                <dd>{formatCurrencyPaise(totals.serviceChargePaise, i18n.language)}</dd>
              </div>
              <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-bold text-slate-900">
                <dt>{t('orders:cart.totalPayable')}</dt>
                <dd>{formatCurrencyPaise(totals.totalPaise, i18n.language)}</dd>
              </div>
            </dl>

            <button
              type="button"
              disabled={submitting}
              onClick={handleCheckout}
              className="min-h-12 w-full rounded-xl bg-emerald-700 px-5 py-3 text-sm font-bold text-white hover:bg-emerald-800 disabled:bg-slate-300"
            >
              {submitting ? t('orders:cart.initiating') : t('orders:cart.checkoutBtn')}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export function StudentOrdersPage() {
  const { t, i18n } = useTranslation(['student', 'orders', 'qr', 'common']);
  const { profile } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [notice, setNotice] = useState('');
  const [qrState, setQrState] = useState({});

  const loadOrders = useCallback(async () => {
    if (!profile?.id) return;
    const { data } = await fetchStudentOrders(profile.id);
    setOrders(data || []);
    setLoading(false);
  }, [profile?.id]);

  useEffect(() => {
    const returnedOrderId = searchParams.get('order_id');
    if (returnedOrderId) {
      setVerifying(true);
      verifyOrderPayment(returnedOrderId).then(async () => {
        setVerifying(false);
        setNotice(t('orders:student.paymentVerifiedNotice'));
        setSearchParams({}, { replace: true });
        await loadOrders();
      });
    } else {
      loadOrders();
    }
  }, [loadOrders, searchParams, setSearchParams, t]);

  useEffect(() => {
    if (!profile?.id) return undefined;
    return subscribeToOrdersRealtime({
      channelName: `student-orders-${profile.id}`,
      filter: `student_id=eq.${profile.id}`,
      onOrderEvent: loadOrders,
      onReconnectResync: loadOrders
    });
  }, [loadOrders, profile?.id]);

  async function handleCancel(orderId) {
    if (!window.confirm(t('orders:student.confirmCancel'))) return;
    await cancelStudentOrder(orderId);
    await loadOrders();
  }

  async function handleManualVerify(orderId) {
    setVerifying(true);
    await verifyOrderPayment(orderId);
    setVerifying(false);
    await loadOrders();
  }

  async function handleToggleQr(orderId) {
    const curr = qrState[orderId];
    if (curr?.open) {
      setQrState((prev) => ({ ...prev, [orderId]: { ...curr, open: false } }));
      return;
    }

    setQrState((prev) => ({ ...prev, [orderId]: { open: true, loading: true, error: '' } }));
    const res = await fetchOrderQrToken(orderId);
    if (!res?.qr_payload) {
      setQrState((prev) => ({
        ...prev,
        [orderId]: { open: true, loading: false, error: t('qr:student.loadError') }
      }));
      return;
    }
    setQrState((prev) => ({
      ...prev,
      [orderId]: {
        open: true,
        loading: false,
        payload: res.qr_payload,
        expiresAt: res.expires_at,
        error: ''
      }
    }));
  }

  const isHi = i18n.language === 'hi';

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-xl font-bold text-slate-900">{t('student:orders.title')}</h2>
      </div>

      {verifying && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
          {t('orders:student.verifyingPayment')}
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          {notice}
        </div>
      )}

      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          {t('common:loading')}
        </div>
      ) : orders.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          {t('student:orders.empty')}
        </div>
      ) : (
        <div className="space-y-4">
          {orders.map((order) => (
            <div
              key={order.id}
              className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-base font-bold text-slate-900">
                    {t('orders:student.orderNumber')} #{order.order_number}
                  </p>
                  <p className="text-xs text-slate-600">
                    {isHi ? order.shops?.name_hi : order.shops?.name_en} •{' '}
                    {formatDateTimeIST(order.placed_at, i18n.language)}
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  <span className="rounded-full bg-blue-100 px-3 py-1 text-xs font-bold text-blue-900">
                    {t(`orders:status.${order.status}`)}
                  </span>
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-bold ${
                      order.payment_status === 'PAID'
                        ? 'bg-emerald-100 text-emerald-800'
                        : order.payment_status === 'FAILED'
                          ? 'bg-red-100 text-red-800'
                          : 'bg-amber-100 text-amber-900'
                    }`}
                  >
                    {t(`orders:paymentStatus.${order.payment_status}`)}
                  </span>
                </div>
              </div>

              <ul className="divide-y divide-slate-100 rounded-lg bg-slate-50 px-3 py-2 text-sm">
                {(order.order_items || []).map((item) => (
                  <li key={item.id} className="flex justify-between py-1">
                    <span>
                      {isHi ? item.name_snapshot_hi : item.name_snapshot_en} × {item.quantity}
                    </span>
                    <span className="font-semibold">
                      {formatCurrencyPaise(item.line_total_paise, i18n.language)}
                    </span>
                  </li>
                ))}
              </ul>

              <div className="flex items-center justify-between text-sm font-bold text-slate-900">
                <span>{t('orders:cart.totalPayable')}</span>
                <span>{formatCurrencyPaise(order.total_paise, i18n.language)}</span>
              </div>

              {order.rejection_reason && (
                <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800">
                  {t('orders:student.rejectionReason')}: {order.rejection_reason}
                </p>
              )}

              {order.payment_status === 'PAID' && (
                <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-emerald-900">
                      {t('qr:student.instruction')}
                    </p>
                    <button
                      type="button"
                      onClick={() => handleToggleQr(order.id)}
                      className="min-h-10 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800"
                    >
                      {qrState[order.id]?.open ? t('qr:student.hideQrBtn') : t('qr:student.showQrBtn')}
                    </button>
                  </div>

                  {qrState[order.id]?.open && (
                    <div className="flex flex-col items-center rounded-lg bg-white p-4">
                      {qrState[order.id]?.loading ? (
                        <p className="text-xs text-slate-600">{t('qr:student.loadingQr')}</p>
                      ) : qrState[order.id]?.error ? (
                        <p className="text-xs font-medium text-red-700">{qrState[order.id].error}</p>
                      ) : (
                        <>
                          <QRCodeSVG value={qrState[order.id].payload} size={200} level="M" />
                          <p className="mt-3 text-xs text-slate-600">
                            {t('qr:student.expiresAt')}:{' '}
                            {formatDateTimeIST(qrState[order.id].expiresAt, i18n.language)}
                          </p>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-wrap gap-2 pt-1">
                {order.status === 'PENDING_PAYMENT' && (
                  <button
                    type="button"
                    onClick={() => handleManualVerify(order.id)}
                    className="min-h-10 rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
                  >
                    {t('orders:student.verifyPaymentBtn')}
                  </button>
                )}
                {(order.status === 'PENDING_PAYMENT' || order.status === 'NEW') && (
                  <button
                    type="button"
                    onClick={() => handleCancel(order.id)}
                    className="min-h-10 rounded-lg border border-red-300 px-3.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                  >
                    {t('orders:student.cancelOrderBtn')}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function StudentProfilePage() {
  const { t, i18n } = useTranslation(['student', 'common']);
  const { profile, changeAppLanguage, refreshProfile } = useAuth();
  const [fullName, setFullName] = useState(profile?.full_name || '');
  const [phone, setPhone] = useState(profile?.phone || '');
  const [selectedLang, setSelectedLang] = useState(i18n.language === 'hi' ? 'hi' : 'en');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);

  useEffect(() => {
    setFullName(profile?.full_name || '');
    setPhone(profile?.phone || '');
  }, [profile]);

  async function handleSave(e) {
    e.preventDefault();
    if (!supabase || !profile) return;
    setSaving(true);
    setMessage(null);

    const { error } = await supabase
      .from('users')
      .update({
        full_name: fullName.trim(),
        phone: phone.trim() || null
      })
      .eq('id', profile.id);

    if (error) {
      setSaving(false);
      setMessage({ ok: false, text: t('student:profile.saveError') });
      return;
    }

    await changeAppLanguage(selectedLang);
    await refreshProfile();
    setSaving(false);
    setMessage({ ok: true, text: t('student:profile.saveSuccess') });
  }

  return (
    <form
      onSubmit={handleSave}
      className="mx-auto max-w-lg space-y-4 rounded-xl border border-slate-200 bg-white p-6"
    >
      <h2 className="text-xl font-bold text-slate-900">{t('student:profile.title')}</h2>

      {message && (
        <div
          className={`rounded-lg border px-4 py-3 text-sm ${
            message.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {message.text}
        </div>
      )}

      <div>
        <label className="block text-sm font-medium text-slate-700">
          {t('student:profile.email')}
        </label>
        <input
          type="email"
          disabled
          value={profile?.email || ''}
          className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-100 px-3.5 py-2.5 text-sm text-slate-500"
        />
      </div>

      <div>
        <label htmlFor="profile-name" className="block text-sm font-medium text-slate-700">
          {t('student:profile.fullName')}
        </label>
        <input
          id="profile-name"
          type="text"
          required
          minLength={2}
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm"
        />
      </div>

      <div>
        <label htmlFor="profile-phone" className="block text-sm font-medium text-slate-700">
          {t('student:profile.phone')}
        </label>
        <input
          id="profile-phone"
          type="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm"
        />
      </div>

      <div>
        <label htmlFor="profile-lang" className="block text-sm font-medium text-slate-700">
          {t('student:profile.language')}
        </label>
        <select
          id="profile-lang"
          value={selectedLang}
          onChange={(e) => setSelectedLang(e.target.value)}
          className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm"
        >
          <option value="en">English</option>
          <option value="hi">हिन्दी</option>
        </select>
      </div>

      <button
        type="submit"
        disabled={saving}
        className="min-h-12 w-full rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:bg-slate-300"
      >
        {saving ? t('common:saving') : t('common:save')}
      </button>
    </form>
  );
}
