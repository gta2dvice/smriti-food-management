import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { QRCodeSVG } from 'qrcode.react';
import { supabase } from '../../lib/supabase.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { useCart } from '../../contexts/CartContext.jsx';
import { ROLES } from '../../lib/roles.js';
import { saveAuthReturnPath } from '../../lib/authNavigation.js';
import { formatCurrencyPaise, formatDateTimeIST, formatNumber } from '../../i18n/formatters.js';
import { getLocalizedText, matchesLocalizedSearch } from '../../i18n/localizedContent.js';
import { fetchPublicMenu, fetchStudentMenu, subscribeToMenuUpdates } from '../../services/menuService.js';
import { fetchOrderQrToken } from '../../services/qrService.js';
import {
  cancelStudentOrder,
  fetchStudentOrders,
  fetchMyOrderQueueEstimates,
  initiateCheckoutAndPay,
  submitOrderRating,
  subscribeToOrdersRealtime,
  verifyOrderPayment
} from '../../services/orderService.js';
import { getQueueWaitRange, getStudentOrderProgress, hasStudentRatedOrder } from '../../lib/orderTracking.js';
import { getStudentOrderListState } from '../../lib/studentOrderListState.js';
import { formatOrderToken } from '../../lib/orderToken.js';

const CHECKOUT_INTENT_KEY = 'smriti_checkout_intent_v1';
const PENDING_PAID_ORDER_KEY = 'smriti_pending_paid_order_v1';

function readPendingPaidOrderId() {
  try {
    return window.sessionStorage.getItem(PENDING_PAID_ORDER_KEY) || '';
  } catch {
    return '';
  }
}

function savePendingPaidOrderId(orderId) {
  try {
    if (orderId) window.sessionStorage.setItem(PENDING_PAID_ORDER_KEY, orderId);
  } catch {
    // Recovery still works in the active page if storage is unavailable.
  }
}

function clearPendingPaidOrderId() {
  try {
    window.sessionStorage.removeItem(PENDING_PAID_ORDER_KEY);
  } catch {
    // Storage may be unavailable in restricted browser contexts.
  }
}

function readCheckoutIntent() {
  try {
    return window.sessionStorage.getItem(CHECKOUT_INTENT_KEY) === '1';
  } catch {
    return false;
  }
}

function clearCheckoutIntent() {
  try {
    window.sessionStorage.removeItem(CHECKOUT_INTENT_KEY);
  } catch {
    // Storage may be unavailable in restricted browser contexts.
  }
}

function getAvailableStock(item, isPublic) {
  if (isPublic || !item.track_inventory) return Number.POSITIVE_INFINITY;
  const inventory = Array.isArray(item.inventory) ? item.inventory[0] : item.inventory;
  return Math.max(0, (inventory?.stock_quantity || 0) - (inventory?.reserved_quantity || 0));
}

export function StudentMenuPage({ publicMode = false }) {
  const { t, i18n } = useTranslation(['student', 'menu', 'orders', 'common']);
  const { addItem, updateQuantity, items: cartItems } = useCart();
  const { profile } = useAuth();
  const [shops, setShops] = useState([]);
  const [categories, setCategories] = useState([]);
  const [items, setItems] = useState([]);
  const [selectedShopId, setSelectedShopId] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [menuError, setMenuError] = useState(false);
  const isPublic = publicMode || !profile;

  const loadMenu = useCallback(async () => {
    setMenuError(false);
    try {
      const res = isPublic ? await fetchPublicMenu() : await fetchStudentMenu();
      setShops(res.shops);
      setCategories(res.categories);
      setItems(res.items);
      setSelectedShopId((prev) => res.shops.some((shop) => shop.id === prev) ? prev : res.shops[0]?.id || '');
      setMenuError(Boolean(res.error));
    } catch (error) {
      console.error('[menu] Unexpected load failure', { name: error?.name || 'UnknownError' });
      setMenuError(true);
    } finally {
      setLoading(false);
    }
  }, [isPublic]);

  useEffect(() => {
    loadMenu();
    if (isPublic) {
      const timer = window.setInterval(loadMenu, 30000);
      return () => window.clearInterval(timer);
    }
    return subscribeToMenuUpdates('student-menu-live', null, loadMenu);
  }, [isPublic, loadMenu]);

  useEffect(() => {
    if (loading || isPublic) return;
    for (const cartItem of cartItems) {
      const menuItem = items.find((entry) => entry.id === cartItem.id);
      if (!menuItem) continue;
      const maximum = !menuItem.is_available
        ? 0
        : menuItem.track_inventory
          ? getAvailableStock(menuItem, isPublic)
          : Number.MAX_SAFE_INTEGER;
      if (cartItem.quantity > maximum) updateQuantity(cartItem.id, maximum, maximum);
    }
  }, [cartItems, items, loading, isPublic, updateQuantity]);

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
      return matchesLocalizedSearch(item, ['name_en', 'name_hi', 'description_en', 'description_hi'], q);
    });
  }, [activeCategoryIds, items, searchQuery, selectedCategoryId, selectedShopId]);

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
                  className={`min-h-11 rounded-lg px-3.5 py-2 text-sm font-semibold ${
                    selectedShopId === shop.id
                      ? 'bg-emerald-700 text-white'
                      : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {getLocalizedText(shop, 'name_en', 'name_hi', i18n.language)}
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
              className={`min-h-11 rounded-full px-4 py-2 text-sm font-semibold ${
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
                className={`min-h-11 rounded-full px-4 py-2 text-sm font-semibold ${
                  selectedCategoryId === cat.id
                    ? 'bg-emerald-700 text-white'
                    : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                }`}
              >
                {getLocalizedText(cat, 'name_en', 'name_hi', i18n.language)}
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
        ) : menuError ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-5 text-sm text-red-900">
            <p>{t('student:public.menuLoadError')}</p>
            <button type="button" onClick={loadMenu} className="inline-flex min-h-11 items-center justify-center rounded-lg border border-red-300 bg-white px-4 font-semibold text-red-900 hover:bg-red-100">{t('student:public.retry')}</button>
          </div>
        ) : shops.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">{t('student:menu.noShops')}</div>
        ) : filteredItems.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
            {t('menu:student.noItems')}
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredItems.map((item) => {
              const availableStock = getAvailableStock(item, isPublic);
              const isOrderable =
                item.is_available && (isPublic || !item.track_inventory || availableStock > 0);
              const name = getLocalizedText(item, 'name_en', 'name_hi', i18n.language);
              const desc = getLocalizedText(item, 'description_en', 'description_hi', i18n.language);
              const selected = cartItems.find((entry) => entry.id === item.id);
              const quantity = selected?.quantity || 0;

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
                        <div className="flex h-32 items-center justify-center bg-slate-100 text-sm font-semibold text-slate-600">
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
                      {desc && <p className="mt-2 text-sm leading-6 text-slate-600">{desc}</p>}
                      {!isPublic && item.track_inventory && <p className="mt-2 text-sm font-medium text-slate-700">{t('menu:student.stockRemaining', { count: availableStock })}</p>}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-4 py-3">
                    <span
                      className={`inline-block rounded-full px-3 py-1.5 text-sm font-semibold ${
                        isOrderable
                          ? 'bg-emerald-100 text-emerald-900'
                          : 'bg-red-100 text-red-900'
                      }`}
                    >
                      {isOrderable ? t('menu:student.availableTag') : item.track_inventory && availableStock === 0 ? t('menu:status.outOfStock') : t('menu:student.unavailableTag')}
                    </span>

                    {isOrderable && quantity === 0 && (
                      <button type="button" onClick={() => addItem(item, () => window.confirm(t('orders:cart.differentShopConfirm')), isPublic ? Number.POSITIVE_INFINITY : availableStock)} className="min-h-11 rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-900">{t('orders:cart.addToCart')}</button>
                    )}
                    {isOrderable && quantity > 0 && (
                      <div className="flex min-h-11 items-center overflow-hidden rounded-lg border border-emerald-800" aria-label={t('orders:cart.quantitySelector', { name })}>
                        <button type="button" aria-label={t('orders:cart.decreaseQuantity', { name })} onClick={() => updateQuantity(item.id, quantity - 1, isPublic ? Number.POSITIVE_INFINITY : availableStock)} className="min-h-11 min-w-11 px-3 text-lg font-semibold text-emerald-950 hover:bg-emerald-50">−</button>
                        <span aria-live="polite" className="min-w-9 px-2 text-center text-base font-bold text-slate-950">{quantity}</span>
                        <button type="button" aria-label={t('orders:cart.increaseQuantity', { name })} disabled={!isPublic && quantity >= availableStock} onClick={() => updateQuantity(item.id, quantity + 1, isPublic ? Number.POSITIVE_INFINITY : availableStock)} className="min-h-11 min-w-11 px-3 text-lg font-semibold text-emerald-950 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:text-slate-400">+</button>
                      </div>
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
  const { t, i18n } = useTranslation(['student', 'orders', 'common', 'menu']);
  const { shopId, items, totals, updateQuantity, removeItem, clearCart } = useCart();
  const { profile } = useAuth();
  const location = useLocation();
  const [instructions, setInstructions] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const navigate = useNavigate();
  const autoCheckoutStarted = useRef(false);
  const handleCheckout = useCallback(async () => {
    if (!shopId || items.length === 0) return;
    if (profile?.role !== ROLES.STUDENT) {
      try {
        window.sessionStorage.setItem(CHECKOUT_INTENT_KEY, '1');
      } catch {
        // The cart is also persisted in CartContext; checkout can still be resumed manually.
      }
      saveAuthReturnPath('/cart');
      navigate('/student/sign-in', { state: { from: '/cart' } });
      return;
    }
    setErrorMsg('');
    setSubmitting(true);

    const { error } = await initiateCheckoutAndPay({
      shopId,
      items,
      specialInstructions: instructions
    });

    setSubmitting(false);

    if (error) {
      clearCheckoutIntent();
      setErrorMsg(t('orders:cart.checkoutFailed'));
      return;
    }

    clearCheckoutIntent();
    clearCart();
    navigate('/student/orders');
  }, [shopId, items, profile?.role, navigate, instructions, t, clearCart]);

  useEffect(() => {
    if (items.length === 0) {
      clearCheckoutIntent();
      return;
    }
    const shouldResume = location.state?.startCheckout || readCheckoutIntent();
    if (profile?.role !== ROLES.STUDENT || !shouldResume || autoCheckoutStarted.current) return;
    autoCheckoutStarted.current = true;
    clearCheckoutIntent();
    handleCheckout();
  }, [handleCheckout, items.length, location.state?.startCheckout, profile?.role]);

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-xl font-bold text-slate-900">{t('student:cart.title')}</h2>
        {items.length > 0 && (
          <button
            type="button"
            onClick={clearCart}
            className="min-h-11 rounded-lg px-3 text-sm font-semibold text-red-800 hover:bg-red-50"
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
                    {getLocalizedText(item, 'name_en', 'name_hi', i18n.language)}
                  </p>
                  <p className="text-xs text-slate-600">
                    {formatCurrencyPaise(item.price_paise, i18n.language)}
                  </p>
                  {Number.isFinite(item.max_quantity) && <p className="mt-1 text-sm font-medium text-slate-700">{t('menu:student.stockRemaining', { count: item.max_quantity })}</p>}
                </div>

                <div className="flex items-center gap-3">
                  <div className="flex items-center rounded-lg border border-slate-300">
                    <button
                      type="button"
                      aria-label={t('orders:cart.decreaseQuantity', { name: getLocalizedText(item, 'name_en', 'name_hi', i18n.language) })}
                      onClick={() => updateQuantity(item.id, item.quantity - 1)}
                      className="min-h-11 min-w-11 px-3 text-lg font-semibold text-slate-900 hover:bg-slate-100"
                    >
                      −
                    </button>
                    <span className="px-3 text-sm font-bold">{item.quantity}</span>
                    <button
                      type="button"
                      aria-label={t('orders:cart.increaseQuantity', { name: getLocalizedText(item, 'name_en', 'name_hi', i18n.language) })}
                      disabled={Number.isFinite(item.max_quantity) && item.quantity >= item.max_quantity}
                      onClick={() => updateQuantity(item.id, item.quantity + 1)}
                      className="min-h-11 min-w-11 px-3 text-lg font-semibold text-slate-900 hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-400"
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
                    className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold text-red-800 hover:bg-red-50"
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

function StudentOrderProgress({ order, aheadCount, queueError, t, language }) {
  const progress = getStudentOrderProgress(order);
  if (!progress) return null;

  const rangeKey = Number.isFinite(aheadCount) ? getQueueWaitRange(aheadCount) : null;
  let estimate = '';
  if (progress === 'preparing') {
    estimate = t('orders:student.preparationEstimate');
  } else if (progress === 'queue' && rangeKey) {
    estimate = t('orders:student.waitingEstimate', {
      estimate: t(`orders:student.waitRanges.${rangeKey}`)
    });
  } else if (progress === 'queue' && queueError) {
    estimate = t('orders:student.queueUnavailable');
  } else if (progress === 'queue') {
    estimate = t('orders:student.queueEstimateLoading');
  }

  return (
    <section className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4" aria-live="polite">
      <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">
        {t('orders:student.paymentConfirmed')}
      </p>
      <h3 className="break-words text-base font-bold leading-6 text-emerald-950">
        {t(`orders:student.progress.${progress}`)}
      </h3>
      {estimate && <p className="text-sm leading-6 text-emerald-950">{estimate}</p>}
      {progress === 'queue' && aheadCount >= 5 && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm leading-6 text-amber-950">
          {t('orders:student.busyMessage', { count: formatNumber(aheadCount, language) })}
        </p>
      )}
      {progress === 'queue' && <p className="text-xs leading-5 text-emerald-800">{t('orders:student.estimateDisclaimer')}</p>}
    </section>
  );
}

function OrderRatingCard({ order, t, onSubmit }) {
  const [rating, setRating] = useState(0);
  const [feedback, setFeedback] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(event) {
    event.preventDefault();
    if (rating < 1 || rating > 5 || submitting) return;
    setSubmitting(true);
    setError('');
    try {
      const success = await onSubmit(order.id, rating, feedback);
      if (!success) setError(t('feedback:submitError'));
    } catch {
      setError(t('feedback:submitError'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
      <div>
        <h3 className="text-base font-bold leading-6 text-stone-950">{t('feedback:collected')}</h3>
        {formatOrderToken(order) && <p className="mt-1 text-sm font-bold text-stone-800">{t('orders:student.orderToken')} {formatOrderToken(order)}</p>}
        <p className="mt-1 text-sm leading-6 text-stone-700">{t('feedback:prompt')}</p>
      </div>
      <fieldset>
        <legend className="mb-2 text-sm font-semibold text-stone-800">{t('feedback:ratingLabel')}</legend>
        <div role="radiogroup" aria-label={t('feedback:ratingLabel')} className="flex flex-wrap gap-2">
          {[1, 2, 3, 4, 5].map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={rating === value}
              aria-label={t('feedback:starLabel', { count: value })}
              onClick={() => setRating(value)}
              className={`inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg border text-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 ${rating >= value ? 'border-amber-400 bg-white text-amber-600' : 'border-stone-300 bg-white text-stone-400'}`}
            >
              ★
            </button>
          ))}
        </div>
      </fieldset>
      <label className="block text-sm font-medium text-stone-800" htmlFor={`rating-feedback-${order.id}`}>
        {t('feedback:optionalFeedback')}
        <textarea
          id={`rating-feedback-${order.id}`}
          maxLength={1000}
          rows={3}
          value={feedback}
          onChange={(event) => setFeedback(event.target.value)}
          className="mt-1 w-full resize-y rounded-lg border border-stone-300 bg-white px-3 py-2.5 text-sm leading-6 text-stone-900 focus:border-emerald-700 focus:outline-none focus:ring-1 focus:ring-emerald-700"
        />
      </label>
      {error && <p role="alert" className="text-sm font-medium text-red-800">{error}</p>}
      <button
        type="submit"
        disabled={rating === 0 || submitting}
        className="min-h-12 w-full rounded-lg bg-emerald-800 px-4 py-3 text-sm font-bold text-white hover:bg-emerald-900 disabled:cursor-not-allowed disabled:bg-stone-400"
      >
        {submitting ? t('feedback:submitting') : t('feedback:submit')}
      </button>
    </form>
  );
}

export function StudentOrdersPage() {
  const { t, i18n } = useTranslation(['student', 'orders', 'qr', 'common', 'feedback']);
  const { profile } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [paymentState, setPaymentState] = useState(() => (
    searchParams.get('order_id') || readPendingPaidOrderId() ? 'checking' : 'idle'
  ));
  const [paymentConfirmedOrderId, setPaymentConfirmedOrderId] = useState('');
  const [notice, setNotice] = useState('');
  const [orderError, setOrderError] = useState('');
  const [qrState, setQrState] = useState({});
  const [queueEstimates, setQueueEstimates] = useState({});
  const [queueError, setQueueError] = useState(false);
  const paymentOrderIdRef = useRef(searchParams.get('order_id') || readPendingPaidOrderId());
  const verifiedReturnProcessedRef = useRef('');

  const loadOrders = useCallback(async ({ showLoading = false } = {}) => {
    if (!profile?.id) return { ok: false, orders: [] };
    if (showLoading) setLoading(true);
    setOrderError('');
    try {
      const { data, error } = await fetchStudentOrders(profile.id);
      if (error) {
        setOrderError(t('orders:student.loadError'));
        setLoading(false);
        return { ok: false, orders: null };
      }
      const nextOrders = data || [];
      setOrders(nextOrders);
      setLoading(false);
      const pendingOrderId = paymentOrderIdRef.current;
      const verifiedOrder = nextOrders.find((order) => order.id === pendingOrderId);
      if (verifiedOrder?.payment_status === 'PAID') {
        setPaymentState('paid');
        setPaymentConfirmedOrderId(verifiedOrder.id);
        paymentOrderIdRef.current = '';
        clearPendingPaidOrderId();
      }
      return { ok: true, orders: nextOrders };
    } catch {
      setOrderError(t('orders:student.loadError'));
      setLoading(false);
      return { ok: false, orders: null };
    }
  }, [profile?.id, t]);

  const refreshQueueEstimates = useCallback(async () => {
    try {
      const { data, error } = await fetchMyOrderQueueEstimates();
      setQueueError(Boolean(error));
      if (!error) {
        setQueueEstimates(Object.fromEntries((data || []).map((row) => [row.order_id, Number(row.orders_ahead)])));
      }
    } catch {
      setQueueError(true);
    }
  }, []);

  const verifyAndLoadPaymentOrder = useCallback(async (orderId) => {
    if (!orderId) return;
    paymentOrderIdRef.current = orderId;
    savePendingPaidOrderId(orderId);
    setVerifying(true);
    setOrderError('');
    setPaymentState('checking');

    try {
      const { data, error } = await verifyOrderPayment(orderId);
      if (error) throw error;

      if (data?.payment_status === 'PAID') {
        setPaymentState('retrieving');
        const result = await loadOrders({ showLoading: true });
        const matchingPaidOrder = result.orders?.some(
          (order) => order.id === orderId && order.payment_status === 'PAID'
        );
        if (result.ok && matchingPaidOrder) {
          setPaymentState('paid');
          setPaymentConfirmedOrderId(orderId);
          paymentOrderIdRef.current = '';
          clearPendingPaidOrderId();
        } else {
          setPaymentState('retrieving');
        }
      } else {
        setPaymentState('unconfirmed');
        await loadOrders({ showLoading: true });
      }
      await refreshQueueEstimates();
    } catch (error) {
      console.error('[orders] Payment/order recovery failed', {
        code: String(error?.code || 'UNKNOWN').slice(0, 80),
        status: Number.isFinite(Number(error?.status ?? error?.statusCode))
          ? Number(error?.status ?? error?.statusCode)
          : null
      });
      // A failed verification call is not evidence that payment failed. Keep the
      // order reference so the student can safely retry without paying again.
      setPaymentState('checking');
      await loadOrders({ showLoading: true });
    } finally {
      setVerifying(false);
    }
  }, [loadOrders, refreshQueueEstimates]);

  useEffect(() => {
    const returnedOrderId = searchParams.get('order_id');
    if (returnedOrderId) {
      paymentOrderIdRef.current = returnedOrderId;
      savePendingPaidOrderId(returnedOrderId);
    }
    const paymentOrderId = returnedOrderId || paymentOrderIdRef.current || readPendingPaidOrderId();
    if (paymentOrderId) {
      if (verifiedReturnProcessedRef.current !== paymentOrderId) {
        verifiedReturnProcessedRef.current = paymentOrderId;
        void verifyAndLoadPaymentOrder(paymentOrderId);
      }
      if (returnedOrderId) setSearchParams({}, { replace: true });
      return;
    }
    void loadOrders({ showLoading: true });
  }, [loadOrders, searchParams, setSearchParams, verifyAndLoadPaymentOrder]);

  useEffect(() => {
    refreshQueueEstimates();
    const timer = window.setInterval(refreshQueueEstimates, 45000);
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') refreshQueueEstimates();
    };
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [refreshQueueEstimates]);

  const hasOrdersNeedingProgressRefresh = orders.some((order) =>
    ['INITIATED', 'PENDING', 'PAID'].includes(order.payment_status) &&
    ['PENDING_PAYMENT', 'NEW', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP'].includes(order.status)
  );

  useEffect(() => {
    if (!hasOrdersNeedingProgressRefresh) return undefined;
    const refreshTrackedOrders = () => {
      loadOrders();
      refreshQueueEstimates();
    };
    const timer = window.setInterval(refreshTrackedOrders, 30000);
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') refreshTrackedOrders();
    };
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [hasOrdersNeedingProgressRefresh, loadOrders, refreshQueueEstimates]);

  useEffect(() => {
    if (!profile?.id) return undefined;
    return subscribeToOrdersRealtime({
      channelName: `student-orders-${profile.id}`,
      filter: `student_id=eq.${profile.id}`,
      onOrderEvent: () => {
        loadOrders();
        refreshQueueEstimates();
      },
      onReconnectResync: () => {
        loadOrders();
        refreshQueueEstimates();
      }
    });
  }, [loadOrders, profile?.id, refreshQueueEstimates]);

  async function handleCancel(orderId) {
    if (!window.confirm(t('orders:student.confirmCancel'))) return;
    await cancelStudentOrder(orderId);
    await loadOrders();
  }

  async function handleRetryOrders() {
    const paymentOrderId = paymentOrderIdRef.current || readPendingPaidOrderId();
    if (paymentOrderId && paymentState !== 'paid') {
      verifiedReturnProcessedRef.current = '';
      await verifyAndLoadPaymentOrder(paymentOrderId);
      return;
    }
    await loadOrders({ showLoading: true });
    await refreshQueueEstimates();
  }

  async function handleSubmitRating(orderId, rating, feedback) {
    const { error } = await submitOrderRating({ orderId, rating, feedback });
    if (error) return false;
    setNotice(t('feedback:thanks'));
    await loadOrders();
    return true;
  }

  async function handleToggleQr(orderId) {
    const curr = qrState[orderId];
    if (curr?.open) {
      setQrState((prev) => ({ ...prev, [orderId]: { open: false } }));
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

  const isPaymentRecovery = paymentState === 'checking' || paymentState === 'retrieving';
  const confirmedOrderToken = formatOrderToken(orders.find((order) => order.id === paymentConfirmedOrderId));
  const orderListState = getStudentOrderListState({
    loading,
    error: Boolean(orderError),
    orders,
    pendingOrderId: paymentOrderIdRef.current
  });

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-xl font-bold text-slate-900">{t('student:orders.title')}</h2>
      </div>

      {paymentState === 'paid' && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900">
          {confirmedOrderToken
            ? t('orders:student.paymentVerifiedWithToken', { token: confirmedOrderToken })
            : t('orders:student.paymentVerifiedNotice')}
        </div>
      )}

      {isPaymentRecovery && (
        <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <p>{t(paymentState === 'retrieving' ? 'orders:student.paymentRetrieving' : 'orders:student.paymentChecking')}</p>
          <button type="button" disabled={verifying} onClick={handleRetryOrders} className="mt-2 min-h-11 rounded-lg border border-amber-400 bg-white px-4 py-2 font-semibold text-amber-950 hover:bg-amber-100 disabled:opacity-60">
            {verifying ? t('orders:student.checkingAgain') : t('orders:student.retryOrder')}
          </button>
        </div>
      )}

      {paymentState === 'unconfirmed' && (
        <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <p>{t('orders:student.paymentNotConfirmed')}</p>
          <button type="button" disabled={verifying} onClick={handleRetryOrders} className="mt-2 min-h-11 rounded-lg border border-amber-400 bg-white px-4 py-2 font-semibold text-amber-950 hover:bg-amber-100 disabled:opacity-60">
            {verifying ? t('orders:student.checkingAgain') : t('orders:student.retryOrder')}
          </button>
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          {notice}
        </div>
      )}

      {orderError && !isPaymentRecovery && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          {orderError} <button type="button" onClick={handleRetryOrders} className="ml-2 min-h-11 font-semibold underline">{t('orders:student.retryOrder')}</button>
        </div>
      )}

      {orderListState === 'loading' ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          {t('common:loading')}
        </div>
      ) : orderListState === 'empty' ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          {t('student:orders.empty')}
        </div>
      ) : orderListState === 'orders' ? (
        <div className="space-y-4">
          {orders.map((order) => (
            <div
              key={order.id}
              className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-lg font-bold text-slate-950">
                    {formatOrderToken(order)
                      ? `${t('orders:student.orderToken')} ${formatOrderToken(order)}`
                      : t('orders:student.tokenPending')}
                  </p>
                  <p className="text-xs text-slate-600">
                    {getLocalizedText(order.shops, 'name_en', 'name_hi', i18n.language)} •{' '}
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
                      {getLocalizedText(item, 'name_snapshot_en', 'name_snapshot_hi', i18n.language)} × {item.quantity}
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

              <StudentOrderProgress
                order={order}
                aheadCount={queueEstimates[order.id]}
                queueError={queueError}
                t={t}
                language={i18n.language}
              />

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
                      className="min-h-11 rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900"
                    >
                      {qrState[order.id]?.open ? t('qr:student.hideQrBtn') : t('qr:student.showQrBtn')}
                    </button>
                  </div>

                  {qrState[order.id]?.open && (
                    <div className="flex flex-col items-center rounded-lg bg-white p-4">
                      {formatOrderToken(order) && <p className="mb-3 text-lg font-bold text-stone-950">{t('orders:student.orderToken')} {formatOrderToken(order)}</p>}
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

              {order.status === 'COMPLETED' && order.payment_status === 'PAID' && !hasStudentRatedOrder(order) && (
                <OrderRatingCard order={order} t={t} onSubmit={handleSubmitRating} />
              )}

              <div className="flex flex-wrap gap-2 pt-1">
                {order.status === 'PENDING_PAYMENT' && (
                  <button
                    type="button"
                    onClick={() => verifyAndLoadPaymentOrder(order.id)}
                    className="min-h-11 rounded-lg bg-blue-800 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-900"
                  >
                    {t('orders:student.verifyPaymentBtn')}
                  </button>
                )}
                {(order.status === 'PENDING_PAYMENT' || order.status === 'NEW') && (
                  <button
                    type="button"
                    onClick={() => handleCancel(order.id)}
                    className="min-h-11 rounded-lg border border-red-300 px-4 py-2 text-sm font-semibold text-red-800 hover:bg-red-50"
                  >
                    {t('orders:student.cancelOrderBtn')}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function StudentProfilePage() {
  const { t } = useTranslation(['student', 'common']);
  const { profile, refreshProfile, signOut } = useAuth();
  const navigate = useNavigate();
  const [fullName, setFullName] = useState(profile?.full_name || '');
  const [phone, setPhone] = useState(profile?.phone || '');
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);

  async function handleSignOut() {
    // Leave the protected route before AuthContext clears the profile; otherwise
    // the guard can redirect to sign-in before this page navigates home.
    navigate('/', { replace: true });
    await signOut();
  }

  useEffect(() => {
    setFullName(profile?.full_name || '');
    setPhone(profile?.phone || '');
  }, [profile]);

  async function handleSave(e) {
    e.preventDefault();
    if (!supabase || !profile) return;
    setSaving(true);
    setMessage(null);
    try {
      const { error } = await supabase
        .from('users')
        .update({
          full_name: fullName.trim(),
          phone: phone.trim() || null
        })
        .eq('id', profile.id);

      if (error) throw error;
      await refreshProfile();
      setEditing(false);
      setMessage({ ok: true, text: t('student:profile.saveSuccess') });
    } catch {
      setMessage({ ok: false, text: t('student:profile.saveError') });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      {message && (
        <div role={message.ok ? 'status' : 'alert'} className={`rounded-lg border px-4 py-3 text-sm ${
            message.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}>
          {message.text}
        </div>
      )}

      <section className="flex flex-wrap items-center gap-4 rounded-xl border border-stone-200 bg-white p-5 sm:p-6">
        <div aria-hidden="true" className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-xl font-bold text-emerald-900">
          {(profile?.full_name || profile?.email || '?').trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toLocaleUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="break-words text-xl font-bold text-stone-950">{t('student:profile.title')}</h1>
          <p className="mt-1 break-words text-base font-semibold text-stone-900">{profile?.full_name || '—'}</p>
          <p className="break-words text-sm text-stone-600">{profile?.email || '—'}</p>
        </div>
        <button type="button" onClick={() => {
          if (editing) {
            setFullName(profile?.full_name || '');
            setPhone(profile?.phone || '');
          }
          setEditing((value) => !value);
          setMessage(null);
        }} className="min-h-11 w-full shrink-0 rounded-lg border border-stone-300 bg-white px-4 py-2.5 text-sm font-semibold text-stone-800 hover:bg-stone-100 sm:w-auto">
          {editing ? t('student:profile.cancelEdit') : t('student:profile.editProfile')}
        </button>
      </section>

      {editing && (
        <form onSubmit={handleSave} className="space-y-4 rounded-xl border border-stone-200 bg-white p-5 sm:p-6">
          <div>
            <label htmlFor="profile-name" className="block text-sm font-medium text-stone-700">{t('student:profile.fullName')}</label>
            <input id="profile-name" type="text" required minLength={2} value={fullName} onChange={(e) => setFullName(e.target.value)} className="mt-1 min-h-11 w-full rounded-lg border border-stone-300 px-3.5 py-2.5 text-sm" />
          </div>
          <div>
            <label htmlFor="profile-phone" className="block text-sm font-medium text-stone-700">{t('student:profile.phone')}</label>
            <input id="profile-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className="mt-1 min-h-11 w-full rounded-lg border border-stone-300 px-3.5 py-2.5 text-sm" />
          </div>
          <button type="submit" disabled={saving} className="min-h-12 rounded-lg bg-emerald-800 px-5 py-3 text-sm font-bold text-white hover:bg-emerald-900 disabled:bg-stone-300">
            {saving ? t('common:saving') : t('common:save')}
          </button>
        </form>
      )}

      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-stone-200 bg-white p-5">
        <div>
          <h2 className="text-base font-bold text-stone-950">{t('student:profile.ordersHeading')}</h2>
          <p className="mt-1 text-sm leading-6 text-stone-600">{t('student:profile.ordersDescription')}</p>
        </div>
        <Link to="/student/orders" className="inline-flex min-h-11 items-center justify-center rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900">
          {t('student:profile.ordersAction')}
        </Link>
      </section>

      <button type="button" onClick={handleSignOut} className="min-h-11 rounded-lg border border-red-300 bg-white px-4 py-2.5 text-sm font-semibold text-red-800 hover:bg-red-50">
        {t('common:signOut')}
      </button>
    </div>
  );
}
