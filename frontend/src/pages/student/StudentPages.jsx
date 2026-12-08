import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { QRCodeSVG } from 'qrcode.react';
import { supabase } from '../../lib/supabase.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { useCart } from '../../contexts/CartContext.jsx';
import { ROLES } from '../../lib/roles.js';
import { getStudentPaymentOrderId, saveAuthReturnPath } from '../../lib/authNavigation.js';
import { formatCurrencyPaise, formatDateTimeIST, formatNumber } from '../../i18n/formatters.js';
import { getLocalizedText, matchesLocalizedSearch } from '../../i18n/localizedContent.js';
import LoadingState from '../../components/common/LoadingState.jsx';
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
import { isValidEmailAddress, normalizeEmailAddress } from '../../lib/accountManagement.js';
import { splitStudentOrdersByTab } from '../../lib/studentOrderViews.js';
import { mapAuthError } from '../../lib/roles.js';
import DisplayPreferences from '../../components/common/DisplayPreferences.jsx';

function StoreIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5 shrink-0 text-emerald-800" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 10h18M5 10V20h14V10M4 10l1.5-6h13L20 10M9 20v-6h6v6" />
      <path d="M4 10a2 2 0 0 0 4 0 2 2 0 0 0 4 0 2 2 0 0 0 4 0 2 2 0 0 0 4 0" />
    </svg>
  );
}

function ShopSelector({ shops, selectedShopId, onSelect, language, t }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches);
  const [anchor, setAnchor] = useState({ left: 16, top: 76 });
  const triggerRef = useRef(null);
  const panelRef = useRef(null);
  const closeRef = useRef(null);
  const focusOnCloseRef = useRef(false);
  const selectedShop = shops.find((shop) => shop.id === selectedShopId) || shops[0];

  useEffect(() => {
    const media = window.matchMedia('(max-width: 639px)');
    const update = (event) => setIsMobile(event.matches);
    setIsMobile(media.matches);
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, []);

  useEffect(() => {
    if (!open) {
      if (focusOnCloseRef.current) {
        triggerRef.current?.focus();
        focusOnCloseRef.current = false;
      }
      return undefined;
    }

    closeRef.current?.focus();
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        focusOnCloseRef.current = true;
        setOpen(false);
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = [...(panelRef.current?.querySelectorAll('button:not(:disabled)') || [])];
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open]);

  function openSelector() {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect && !isMobile) {
      const panelWidth = Math.min(352, window.innerWidth - 32);
      setAnchor({
        left: Math.max(16, Math.min(rect.left, window.innerWidth - panelWidth - 16)),
        top: Math.max(16, Math.min(rect.bottom + 8, window.innerHeight - 280))
      });
    }
    setOpen(true);
  }

  function chooseShop(shopId) {
    onSelect(shopId);
    focusOnCloseRef.current = true;
    setOpen(false);
  }

  if (!selectedShop) return null;

  return (
    <div className="relative flex min-w-0 items-center">
      <StoreIcon />
      <div className="ml-2 min-w-0">
        <p className="text-xs font-medium leading-4 text-stone-600">{t('student:menu.orderingFrom')}</p>
        {shops.length === 1 ? (
          <p className="break-words text-sm font-bold leading-5 text-stone-950">{getLocalizedText(selectedShop, 'name_en', 'name_hi', language)}</p>
        ) : (
          <button
            ref={triggerRef}
            type="button"
            aria-label={t('student:menu.changeCanteen', { shop: getLocalizedText(selectedShop, 'name_en', 'name_hi', language) })}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-controls={id}
            onClick={openSelector}
            className="inline-flex min-h-9 max-w-full items-center gap-2 rounded-md text-left text-sm font-bold leading-5 text-stone-950 hover:text-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
          >
            <span className="truncate">{getLocalizedText(selectedShop, 'name_en', 'name_hi', language)}</span>
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="h-4 w-4 shrink-0" stroke="currentColor" strokeWidth="2"><path d="m5 7 5 5 5-5" /></svg>
          </button>
        )}
      </div>

      {open && (
        <div className="fixed inset-0 z-50" onMouseDown={(event) => {
          if (!panelRef.current?.contains(event.target)) {
            focusOnCloseRef.current = true;
            setOpen(false);
          }
        }}>
          {isMobile && <div aria-hidden="true" className="absolute inset-0 bg-stone-950/35" />}
          <section
            id={id}
            ref={panelRef}
            role="dialog"
            aria-modal={isMobile ? 'true' : undefined}
            aria-labelledby={`${id}-title`}
            className={`fixed inset-x-0 bottom-0 rounded-t-2xl border border-stone-200 bg-white p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-xl sm:inset-x-auto sm:bottom-auto sm:w-[min(22rem,calc(100vw-2rem))] sm:rounded-xl sm:p-4 sm:pb-4`}
            style={isMobile ? undefined : { left: `${anchor.left}px`, top: `${anchor.top}px` }}
          >
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 id={`${id}-title`} className="text-base font-bold text-stone-950">{t('student:menu.chooseCanteen')}</h2>
              <button ref={closeRef} type="button" onClick={() => { focusOnCloseRef.current = true; setOpen(false); }} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-stone-700 hover:bg-stone-100" aria-label={t('common:close')}>
                <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="h-5 w-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="m5 5 10 10M15 5 5 15" /></svg>
              </button>
            </div>
            <div className="max-h-[60vh] space-y-1 overflow-y-auto sm:max-h-80">
              {shops.map((shop) => {
                const isSelected = shop.id === selectedShopId;
                return (
                  <button
                    key={shop.id}
                    type="button"
                    aria-current={isSelected ? 'true' : undefined}
                    onClick={() => chooseShop(shop.id)}
                    className={`flex min-h-12 w-full items-center justify-between gap-3 rounded-lg px-3 text-left text-sm font-semibold ${isSelected ? 'bg-emerald-50 text-emerald-900' : 'text-stone-800 hover:bg-stone-100'}`}
                  >
                    <span className="break-words">{getLocalizedText(shop, 'name_en', 'name_hi', language)}</span>
                    {isSelected && <span aria-hidden="true" className="text-emerald-800">✓</span>}
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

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
  const [failedImageIds, setFailedImageIds] = useState(() => new Set());
  const isPublic = publicMode || !profile;

  const loadMenu = useCallback(async () => {
    setMenuError(false);
    try {
      const res = isPublic ? await fetchPublicMenu() : await fetchStudentMenu();
      setShops(res.shops);
      setCategories(res.categories);
      setItems(res.items);
      setFailedImageIds(new Set());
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
        <section className="flex min-h-14 items-center rounded-xl border border-stone-200 bg-white px-4 py-2.5">
          <ShopSelector
            shops={shops}
            selectedShopId={selectedShopId}
            language={i18n.language}
            t={t}
            onSelect={(shopId) => {
              setSelectedShopId(shopId);
              setSelectedCategoryId('ALL');
            }}
          />
        </section>
      )}

      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="no-scrollbar flex max-w-full flex-nowrap gap-2 overflow-x-auto pb-1" role="group" aria-label={t('student:menu.categories')}>
            <button
              type="button"
              aria-pressed={selectedCategoryId === 'ALL'}
              onClick={() => setSelectedCategoryId('ALL')}
              className={`min-h-11 shrink-0 rounded-full px-4 py-2 text-sm font-semibold ${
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
                aria-pressed={selectedCategoryId === cat.id}
                onClick={() => setSelectedCategoryId(cat.id)}
                className={`min-h-11 shrink-0 rounded-full px-4 py-2 text-sm font-semibold ${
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
            aria-label={t('menu:student.searchPlaceholder')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('menu:student.searchPlaceholder')}
            className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm sm:w-64"
          />
        </div>

        {loading ? (
          <LoadingState label={t('common:loading')} variant="menu" />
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
              const category = categories.find((entry) => entry.id === item.category_id);
              const categoryName = category
                ? getLocalizedText(category, 'name_en', 'name_hi', i18n.language)
                : t('menu:student.foodPlaceholder');
              const selected = cartItems.find((entry) => entry.id === item.id);
              const quantity = selected?.quantity || 0;
              const hasImage = Boolean(item.image_url && !failedImageIds.has(item.id));

              return (
                <article
                  key={item.id}
                  className={`flex h-full flex-col justify-between overflow-hidden rounded-2xl border bg-white shadow-xs transition-shadow hover:shadow-sm ${
                    isOrderable ? 'border-slate-200' : 'border-slate-200 opacity-75'
                  }`}
                >
                  <div>
                    <div className={`w-full overflow-hidden ${hasImage ? 'aspect-video bg-slate-100' : 'flex h-16 items-center gap-2 bg-emerald-50 px-4'}`}>
                      {hasImage ? (
                        <img
                          src={item.image_url}
                          alt={name}
                          loading="lazy"
                          decoding="async"
                          onError={() => setFailedImageIds((previous) => new Set(previous).add(item.id))}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex min-w-0 items-center gap-3 text-sm font-semibold text-emerald-900">
                          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-6 w-6 shrink-0" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M6 4v6m-2-6v3a2 2 0 0 0 4 0V4m-2 5v11M15 4v16m0-16c3 2 4 5 4 8h-4" /></svg>
                          <span className="truncate">{categoryName}</span>
                        </div>
                      )}
                    </div>

                    <div className="p-4">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="min-w-0 break-words text-base font-bold leading-6 text-slate-900">{name}</h3>
                        <span className="shrink-0 text-lg font-extrabold text-emerald-900 sm:text-xl">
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

    const { data, error } = await initiateCheckoutAndPay({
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
    const params = new globalThis.URLSearchParams({ smriti_order_id: data.order_id });
    navigate(`/student/orders?${params}`);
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

  const progressIndexes = { queue: 0, preparing: 1, ready: 2, collected: 3 };
  const currentIndex = progressIndexes[progress];
  const stages = ['confirmed', 'preparing', 'ready', 'collected'];
  const rangeKey = Number.isFinite(aheadCount) ? getQueueWaitRange(aheadCount) : null;
  let estimate = '';
  if (['queue', 'preparing'].includes(progress) && rangeKey) {
    estimate = t('orders:student.waitingEstimate', {
      estimate: t(`orders:student.waitRanges.${rangeKey}`)
    });
  }

  return (
    <section className="space-y-3 border-y border-stone-100 py-3" aria-live="polite" aria-label={t('orders:student.orderProgress')}>
      <ol className="grid grid-cols-4 gap-1">
        {stages.map((stage, index) => {
          const isComplete = index < currentIndex;
          const isCurrent = index === currentIndex;
          return (
            <li key={stage} aria-current={isCurrent ? 'step' : undefined} className="min-w-0 text-center">
              <span className={`mx-auto flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold ${isComplete || isCurrent ? 'bg-emerald-800 text-white' : 'bg-stone-100 text-stone-600'}`}>
                {isComplete ? '✓' : index + 1}
              </span>
              <span className={`mt-1 block break-words text-[0.7rem] leading-4 ${isCurrent ? 'font-bold text-emerald-900' : 'text-stone-600'}`}>
                {t(`orders:student.stages.${stage}`)}
              </span>
            </li>
          );
        })}
      </ol>
      <p className="text-sm font-semibold leading-5 text-stone-900">{t(`orders:student.progress.${progress}`)}</p>
      {estimate && <p className="text-sm leading-5 text-stone-700">{estimate}</p>}
      {!estimate && queueError && ['queue', 'preparing'].includes(progress) && (
        <p className="text-sm leading-5 text-stone-600">{t('orders:student.queueUnavailable')}</p>
      )}
      {progress === 'queue' && aheadCount >= 5 && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm leading-5 text-amber-950">
          {t('orders:student.busyMessage', { count: formatNumber(aheadCount, language) })}
        </p>
      )}
      {estimate && <p className="text-xs leading-4 text-stone-600">{t('orders:student.estimateDisclaimer')}</p>}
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
  const returnedOrderId = getStudentPaymentOrderId(searchParams);
  const [orders, setOrders] = useState([]);
  const [activeOrderTab, setActiveOrderTab] = useState('active');
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [paymentState, setPaymentState] = useState(() => (
    returnedOrderId || readPendingPaidOrderId() ? 'checking' : 'idle'
  ));
  const [paymentConfirmedOrderId, setPaymentConfirmedOrderId] = useState('');
  const [notice, setNotice] = useState('');
  const [orderError, setOrderError] = useState('');
  const [qrState, setQrState] = useState({});
  const [queueEstimates, setQueueEstimates] = useState({});
  const [queueError, setQueueError] = useState(false);
  const paymentOrderIdRef = useRef(returnedOrderId || readPendingPaidOrderId());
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
      setQueueEstimates(error
        ? {}
        : Object.fromEntries((data || []).map((row) => [row.order_id, Number(row.orders_ahead)])));
    } catch {
      setQueueError(true);
      setQueueEstimates({});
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
  }, [loadOrders, returnedOrderId, setSearchParams, verifyAndLoadPaymentOrder]);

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

    const loadingTicket = { open: true, loading: true };
    setQrState((prev) => ({ ...prev, [orderId]: loadingTicket }));
    const res = await fetchOrderQrToken(orderId);
    const ticket = res?.qr_payload
      ? { open: true, payload: res.qr_payload, expiresAt: res.expires_at }
      : { open: true, errorCode: res?.error || res?.code || 'QR_ISSUE_FAILED' };
    setQrState((prev) => {
      if (prev[orderId] !== loadingTicket) return prev;
      return { ...prev, [orderId]: ticket };
    });
  }

  const isPaymentRecovery = paymentState === 'checking' || paymentState === 'retrieving';
  const confirmedOrderToken = formatOrderToken(orders.find((order) => order.id === paymentConfirmedOrderId));
  const orderListState = getStudentOrderListState({
    loading,
    error: Boolean(orderError),
    orders,
    pendingOrderId: paymentOrderIdRef.current
  });
  const orderGroups = useMemo(() => splitStudentOrdersByTab(orders), [orders]);
  const visibleOrders = activeOrderTab === 'history' ? orderGroups.history : orderGroups.active;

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
        <LoadingState label={t('common:loading')} />
      ) : orderListState === 'empty' ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          {t('student:orders.empty')}
        </div>
      ) : orderListState === 'orders' ? (
        <div className="space-y-4">
          <div role="tablist" aria-label={t('orders:student.orderTabs')} className="inline-flex max-w-full rounded-lg bg-stone-100 p-1">
            {['active', 'history'].map((tab) => {
              const selected = activeOrderTab === tab;
              const count = orderGroups[tab].length;
              return (
                <button
                  key={tab}
                  id={`student-orders-${tab}-tab`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={`student-orders-${tab}-panel`}
                  onClick={() => setActiveOrderTab(tab)}
                  className={`min-h-11 rounded-md px-3 text-sm font-semibold sm:px-4 ${selected ? 'bg-white text-stone-950 shadow-xs' : 'text-stone-600 hover:text-stone-950'}`}
                >
                  {t(`orders:student.${tab === 'active' ? 'activeOrders' : 'orderHistory'}`)} <span className="ml-1 text-xs">{formatNumber(count, i18n.language)}</span>
                </button>
              );
            })}
          </div>

          <div id={`student-orders-${activeOrderTab}-panel`} role="tabpanel" aria-labelledby={`student-orders-${activeOrderTab}-tab`} className="space-y-3">
            {visibleOrders.length === 0 ? (
              <div className="rounded-xl border border-stone-200 bg-white p-5 text-sm text-stone-600">
                {t(`orders:student.${activeOrderTab === 'active' ? 'noActiveOrders' : 'noOrderHistory'}`)}
              </div>
            ) : visibleOrders.map((order) => (
              <article key={order.id} className="space-y-3 rounded-xl border border-stone-200 bg-white p-4 shadow-xs sm:p-5">
                <header className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold uppercase tracking-wide text-stone-600">{t('orders:student.orderToken')}</p>
                    <p className="mt-0.5 text-3xl font-extrabold leading-9 tracking-tight text-emerald-900">
                      {formatOrderToken(order) || t('orders:student.tokenPending')}
                    </p>
                    <p className="break-words text-sm font-semibold text-stone-900">{getLocalizedText(order.shops, 'name_en', 'name_hi', i18n.language)}</p>
                    <p className="text-xs leading-5 text-stone-600">{formatDateTimeIST(order.placed_at, i18n.language)}</p>
                  </div>

                  <div className="flex max-w-full flex-wrap gap-2">
                    <span className="rounded-full bg-stone-100 px-3 py-1.5 text-xs font-bold text-stone-800">{t(`orders:status.${order.status}`)}</span>
                    <span className={`rounded-full px-3 py-1.5 text-xs font-bold ${
                      order.payment_status === 'PAID'
                        ? 'bg-emerald-100 text-emerald-800'
                        : order.payment_status === 'FAILED'
                          ? 'bg-red-100 text-red-800'
                          : 'bg-amber-100 text-amber-900'
                    }`}>
                      {t(`orders:paymentStatus.${order.payment_status}`)}
                    </span>
                  </div>
                </header>

                <StudentOrderProgress
                  order={order}
                  aheadCount={queueEstimates[order.id]}
                  queueError={queueError}
                  t={t}
                  language={i18n.language}
                />

                <ul className="divide-y divide-stone-100 text-sm">
                  {(order.order_items || []).map((item) => (
                    <li key={item.id} className="flex items-start justify-between gap-3 py-2">
                      <span className="min-w-0 break-words text-stone-800">
                        {getLocalizedText(item, 'name_snapshot_en', 'name_snapshot_hi', i18n.language)} × {formatNumber(item.quantity, i18n.language)}
                      </span>
                      <span className="shrink-0 font-semibold text-stone-900">{formatCurrencyPaise(item.line_total_paise, i18n.language)}</span>
                    </li>
                  ))}
                </ul>

                <div className="flex items-center justify-between gap-3 border-t border-stone-100 pt-3 text-sm font-bold text-stone-950">
                  <span>{t(order.payment_status === 'PAID' ? 'orders:cart.totalPaid' : 'orders:cart.totalPayable')}</span>
                  <span>{formatCurrencyPaise(order.total_paise, i18n.language)}</span>
                </div>

                {order.rejection_reason && (
                  <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
                    {t('orders:student.rejectionReason')}: {order.rejection_reason}
                  </p>
                )}

                {order.payment_status === 'PAID' && (
                  <div>
                    <button
                      type="button"
                      aria-expanded={Boolean(qrState[order.id]?.open)}
                      onClick={() => handleToggleQr(order.id)}
                      className="min-h-11 rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-bold text-white hover:bg-emerald-900"
                    >
                      {qrState[order.id]?.open ? t('qr:student.hideQrBtn') : t('qr:student.showQrBtn')}
                    </button>

                    {qrState[order.id]?.open && (
                      <section aria-label={t('qr:student.ticketTitle')} className="qr-code-surface mt-3 rounded-xl p-4 sm:p-6">
                        <div className="mx-auto max-w-md text-center">
                          <h3 className="text-xs font-semibold uppercase tracking-wide">{t('qr:student.ticketTitle')}</h3>
                          <p className="mt-1 break-words text-3xl font-extrabold tracking-tight">{formatOrderToken(order) || t('orders:student.tokenPending')}</p>
                          <p className="mt-1 break-words text-base font-bold">{getLocalizedText(order.shops, 'name_en', 'name_hi', i18n.language)}</p>
                          <p className="mt-1 text-sm font-semibold">{t(`orders:status.${order.status}`)}</p>
                        </div>
                        {qrState[order.id]?.loading ? (
                          <p role="status" className="mt-4 text-center text-sm">{t('qr:student.loadingQr')}</p>
                        ) : qrState[order.id]?.errorCode ? (
                          <p role="alert" className="qr-ticket-error mt-4 text-center text-sm font-medium">
                            {t([`qr:student.errors.${qrState[order.id].errorCode}`, 'qr:student.loadError'])}
                          </p>
                        ) : (
                          <>
                            <div className="mx-auto mt-4 w-fit max-w-full">
                              <QRCodeSVG value={qrState[order.id].payload} size={240} level="M" marginSize={4}
                                fgColor="#000000" bgColor="#ffffff" className="h-auto max-w-full" title={t('qr:student.ticketTitle')} />
                            </div>
                            <p className="mx-auto mt-4 max-w-md text-center text-sm leading-5">{t('qr:student.instruction')}</p>
                            <p className="mt-2 text-center text-xs">
                              {t('qr:student.expiresAt')}: {formatDateTimeIST(qrState[order.id].expiresAt, i18n.language)}
                            </p>
                          </>
                        )}
                      </section>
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
                      className="min-h-11 rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-900"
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
              </article>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function StudentProfilePage() {
  const { t, i18n } = useTranslation(['student', 'common', 'auth', 'errors']);
  const {
    profile,
    session,
    refreshProfile,
    signOut,
    updateEmail,
    updatePassword,
    requestPasswordReset,
    sendReauthenticationCode
  } = useAuth();
  const navigate = useNavigate();
  const [fullName, setFullName] = useState(profile?.full_name || '');
  const [phone, setPhone] = useState(profile?.phone || '');
  const [newEmail, setNewEmail] = useState('');
  const [pendingEmail, setPendingEmail] = useState(session?.user?.new_email || '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [confirmPasswordVisible, setConfirmPasswordVisible] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [emailUpdating, setEmailUpdating] = useState(false);
  const [passwordUpdating, setPasswordUpdating] = useState(false);
  const [resettingPassword, setResettingPassword] = useState(false);
  const [emailMessage, setEmailMessage] = useState(null);
  const [passwordMessage, setPasswordMessage] = useState(null);
  const [profileMessage, setProfileMessage] = useState(null);
  const [reauthPurpose, setReauthPurpose] = useState('');
  const [reauthCode, setReauthCode] = useState('');
  const [reauthCodeSent, setReauthCodeSent] = useState(false);
  const [sendingReauthCode, setSendingReauthCode] = useState(false);

  async function handleSignOut() {
    setProfileMessage(null);
    const { error } = await signOut();
    if (error) {
      setProfileMessage({ ok: false, text: t('student:profile.signOutError') });
      return;
    }
    // Navigate after the session is cleared so the protected route cannot race
    // this navigation and send the student back to sign-in.
    navigate('/', { replace: true });
  }

  useEffect(() => {
    setFullName(profile?.full_name || '');
    setPhone(profile?.phone || '');
    if (session?.user?.new_email) setPendingEmail(normalizeEmailAddress(session.user.new_email));
    if (pendingEmail && normalizeEmailAddress(profile?.email) === pendingEmail) {
      setPendingEmail('');
      setNewEmail('');
      setEmailMessage({ ok: true, text: t('student:profile.emailChangeConfirmed') });
    }
  }, [profile, pendingEmail, session?.user?.new_email, t]);

  async function handleSave(e) {
    e.preventDefault();
    if (!supabase || !profile) return;
    setSaving(true);
    setProfileMessage(null);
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
      setProfileMessage({ ok: true, text: t('student:profile.saveSuccess') });
    } catch {
      setProfileMessage({ ok: false, text: t('student:profile.saveError') });
    } finally {
      setSaving(false);
    }
  }

  function clearReauthentication() {
    setReauthPurpose('');
    setReauthCode('');
    setReauthCodeSent(false);
  }

  function isReauthenticationError(error) {
    const code = String(error?.code || '').toLowerCase();
    return code === 'reauthentication_needed' || code === 'reauthentication_not_valid';
  }

  function startReauthentication(purpose, invalid = false) {
    setReauthPurpose(purpose);
    setReauthCodeSent(invalid);
    if (invalid) setEmailMessage(purpose === 'email' ? { ok: false, text: t('student:profile.reauthCodeInvalid') } : null);
    if (invalid && purpose === 'password') setPasswordMessage({ ok: false, text: t('student:profile.reauthCodeInvalid') });
    if (!invalid) {
      const message = { ok: false, text: t('student:profile.reauthRequired') };
      if (purpose === 'email') setEmailMessage(message);
      else setPasswordMessage(message);
    }
  }

  async function handleSendReauthenticationCode(purpose) {
    setSendingReauthCode(true);
    if (purpose !== reauthPurpose) {
      setReauthCode('');
      setReauthCodeSent(false);
    }
    setReauthPurpose(purpose);
    try {
      const { error } = await sendReauthenticationCode();
      if (error) {
        const message = { ok: false, text: mapAuthError(error, i18n.language) };
        if (purpose === 'email') setEmailMessage(message);
        else setPasswordMessage(message);
        return;
      }
      setReauthCodeSent(true);
      const message = { ok: true, text: t('student:profile.reauthCodeSent') };
      if (purpose === 'email') setEmailMessage(message);
      else setPasswordMessage(message);
    } catch {
      const message = { ok: false, text: mapAuthError({ message: 'network error' }, i18n.language) };
      if (purpose === 'email') setEmailMessage(message);
      else setPasswordMessage(message);
    } finally {
      setSendingReauthCode(false);
    }
  }

  async function handleEmailChange(event) {
    event.preventDefault();
    setEmailMessage(null);
    const normalizedEmail = normalizeEmailAddress(newEmail);
    if (!isValidEmailAddress(normalizedEmail)) {
      setEmailMessage({ ok: false, text: t('student:profile.emailInvalid') });
      return;
    }
    if (normalizedEmail === normalizeEmailAddress(profile?.email)) {
      setEmailMessage({ ok: false, text: t('student:profile.emailSame') });
      return;
    }
    if (reauthPurpose === 'email' && reauthCodeSent && !reauthCode.trim()) {
      setEmailMessage({ ok: false, text: t('student:profile.reauthCodeRequired') });
      return;
    }

    setEmailUpdating(true);
    try {
      const { error } = await updateEmail(normalizedEmail, reauthPurpose === 'email' && reauthCodeSent ? reauthCode.trim() : null);
      if (error) {
        if (isReauthenticationError(error)) {
          startReauthentication('email', String(error?.code || '').toLowerCase() === 'reauthentication_not_valid');
        } else {
          setEmailMessage({ ok: false, text: t('student:profile.emailUpdateError') });
        }
        return;
      }
      setPendingEmail(normalizedEmail);
      setNewEmail('');
      setEmailMessage({ ok: true, text: t('student:profile.emailChangeSent', { email: normalizedEmail }) });
      clearReauthentication();
    } catch (error) {
      setEmailMessage({ ok: false, text: isReauthenticationError(error) ? t('student:profile.reauthRequired') : t('student:profile.emailUpdateError') });
      if (isReauthenticationError(error)) startReauthentication('email');
    } finally {
      setEmailUpdating(false);
    }
  }

  async function handlePasswordChange(event) {
    event.preventDefault();
    setPasswordMessage(null);
    if (password.length < 8) {
      setPasswordMessage({ ok: false, text: t('errors:AUTH_WEAK_PASSWORD') });
      return;
    }
    if (password !== confirmPassword) {
      setPasswordMessage({ ok: false, text: t('auth:passwordsDoNotMatch') });
      return;
    }
    if (reauthPurpose === 'password' && reauthCodeSent && !reauthCode.trim()) {
      setPasswordMessage({ ok: false, text: t('student:profile.reauthCodeRequired') });
      return;
    }

    setPasswordUpdating(true);
    try {
      const { error } = await updatePassword(password, reauthPurpose === 'password' && reauthCodeSent ? reauthCode.trim() : null);
      if (error) {
        if (isReauthenticationError(error)) {
          startReauthentication('password', String(error?.code || '').toLowerCase() === 'reauthentication_not_valid');
        } else {
          setPasswordMessage({ ok: false, text: mapAuthError(error, i18n.language) });
        }
        return;
      }
      setPassword('');
      setConfirmPassword('');
      clearReauthentication();
      setPasswordMessage({ ok: true, text: t('student:profile.passwordUpdated') });
    } catch (error) {
      setPasswordMessage({ ok: false, text: mapAuthError(error, i18n.language) });
    } finally {
      setPasswordUpdating(false);
    }
  }

  async function handlePasswordReset() {
    setPasswordMessage(null);
    setResettingPassword(true);
    try {
      const { error } = await requestPasswordReset(profile?.email || '');
      if (error) setPasswordMessage({ ok: false, text: mapAuthError(error, i18n.language) });
      else setPasswordMessage({ ok: true, text: t('student:profile.resetEmailSent') });
    } catch {
      setPasswordMessage({ ok: false, text: mapAuthError({ message: 'network error' }, i18n.language) });
    } finally {
      setResettingPassword(false);
    }
  }

  function reauthenticationFields(purpose) {
    if (reauthPurpose !== purpose) return null;
    const setMessage = purpose === 'email' ? setEmailMessage : setPasswordMessage;
    return (
      <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
        <p className="text-sm leading-5 text-amber-950">{t('student:profile.reauthInstructions')}</p>
        {!reauthCodeSent ? (
          <button type="button" disabled={sendingReauthCode} onClick={() => handleSendReauthenticationCode(purpose)} className="min-h-11 rounded-lg border border-amber-400 bg-white px-3.5 text-sm font-semibold text-amber-950 hover:bg-amber-100 disabled:opacity-60">
            {sendingReauthCode ? t('student:profile.sendingReauthCode') : t('student:profile.sendReauthCode')}
          </button>
        ) : (
          <div className="space-y-2">
            <label className="block text-sm font-semibold text-amber-950">
              {t('student:profile.reauthCodeLabel')}
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={12}
                value={reauthCode}
                onChange={(event) => setReauthCode(event.target.value.trim())}
                className="mt-1 min-h-11 w-full rounded-lg border border-amber-300 bg-white px-3.5 text-sm text-stone-950"
              />
            </label>
            <button type="button" disabled={sendingReauthCode} onClick={() => handleSendReauthenticationCode(purpose)} className="min-h-11 px-2 text-sm font-semibold text-amber-950 underline-offset-2 hover:underline disabled:opacity-60">
              {sendingReauthCode ? t('student:profile.sendingReauthCode') : t('student:profile.resendReauthCode')}
            </button>
          </div>
        )}
        {reauthPurpose === purpose && (
          <button type="button" onClick={() => { clearReauthentication(); setMessage(null); }} className="min-h-11 px-2 text-sm font-semibold text-stone-700 underline">
            {t('student:profile.cancelReauth')}
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4 pb-4">
      <div>
        <h1 className="text-xl font-bold text-stone-950">{t('student:profile.title')}</h1>
        <p className="mt-1 text-sm leading-5 text-stone-600">{t('student:profile.description')}</p>
      </div>

      {profileMessage && <p role={profileMessage.ok ? 'status' : 'alert'} className={`rounded-lg border px-4 py-3 text-sm ${profileMessage.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-200 bg-red-50 text-red-900'}`}>{profileMessage.text}</p>}

      <section className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-stone-950">{t('student:profile.personalInfo')}</h2>
            <p className="mt-1 text-sm text-stone-600">{t('student:profile.personalInfoHint')}</p>
          </div>
          <button type="button" onClick={() => {
            if (editing) {
              setFullName(profile?.full_name || '');
              setPhone(profile?.phone || '');
            }
            setEditing((value) => !value);
            setProfileMessage(null);
          }} className="min-h-11 w-full rounded-lg border border-stone-300 px-4 py-2.5 text-sm font-semibold text-stone-800 hover:bg-stone-100 sm:w-auto">
            {editing ? t('student:profile.cancelEdit') : t('student:profile.editProfile')}
          </button>
        </div>

        {editing ? (
          <form onSubmit={handleSave} className="grid gap-3 sm:grid-cols-2">
            <label htmlFor="profile-name" className="block text-sm font-semibold text-stone-700">
              {t('student:profile.fullName')}
              <input id="profile-name" type="text" required minLength={2} maxLength={120} autoComplete="name" value={fullName} onChange={(event) => setFullName(event.target.value)} className="mt-1 min-h-11 w-full rounded-lg border border-stone-300 px-3.5 py-2.5 text-sm font-normal text-stone-950" />
            </label>
            <label htmlFor="profile-phone" className="block text-sm font-semibold text-stone-700">
              {t('student:profile.phone')}
              <input id="profile-phone" type="tel" autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} className="mt-1 min-h-11 w-full rounded-lg border border-stone-300 px-3.5 py-2.5 text-sm font-normal text-stone-950" />
            </label>
            {profileMessage && <p role={profileMessage.ok ? 'status' : 'alert'} className={`sm:col-span-2 text-sm ${profileMessage.ok ? 'text-emerald-800' : 'text-red-800'}`}>{profileMessage.text}</p>}
            <button type="submit" disabled={saving} className="min-h-11 rounded-lg bg-emerald-800 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-900 disabled:opacity-60 sm:col-span-2 sm:w-fit">
              {saving ? t('common:saving') : t('common:save')}
            </button>
          </form>
        ) : (
          <dl className="grid gap-3 sm:grid-cols-2">
            <div className="min-w-0 rounded-lg bg-stone-50 p-3">
              <dt className="text-xs font-semibold text-stone-600">{t('student:profile.fullName')}</dt>
              <dd className="mt-1 break-words text-sm font-semibold text-stone-950">{profile?.full_name || '—'}</dd>
            </div>
            <div className="min-w-0 rounded-lg bg-stone-50 p-3">
              <dt className="text-xs font-semibold text-stone-600">{t('student:profile.phone')}</dt>
              <dd className="mt-1 break-words text-sm font-semibold text-stone-950">{profile?.phone || '—'}</dd>
            </div>
            <div className="min-w-0 rounded-lg bg-stone-50 p-3 sm:col-span-2">
              <dt className="text-xs font-semibold text-stone-600">{t('student:profile.verifiedEmail')}</dt>
              <dd className="mt-1 break-words text-sm font-semibold text-stone-950">{profile?.email || '—'}</dd>
            </div>
          </dl>
        )}
        {profileMessage && !editing && <p role={profileMessage.ok ? 'status' : 'alert'} className={`text-sm ${profileMessage.ok ? 'text-emerald-800' : 'text-red-800'}`}>{profileMessage.text}</p>}
      </section>

      <section className="space-y-3 rounded-xl border border-stone-200 bg-white p-4 sm:p-5">
        <div>
          <h2 className="text-base font-bold text-stone-950">{t('student:profile.emailSection')}</h2>
          <p className="mt-1 break-words text-sm leading-5 text-stone-600">{t('student:profile.emailChangeHint')}</p>
        </div>
        {pendingEmail && (
          <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm leading-5 text-amber-950">
            {t('student:profile.pendingEmail', { email: pendingEmail })}
          </p>
        )}
        {emailMessage && <p role={emailMessage.ok ? 'status' : 'alert'} className={`rounded-lg border px-3 py-2.5 text-sm leading-5 ${emailMessage.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-200 bg-red-50 text-red-900'}`}>{emailMessage.text}</p>}
        <form onSubmit={handleEmailChange} className="space-y-3">
          <label htmlFor="profile-new-email" className="block text-sm font-semibold text-stone-700">
            {t('student:profile.newEmail')}
            <input id="profile-new-email" type="email" autoComplete="email" maxLength={254} required value={newEmail} onChange={(event) => setNewEmail(event.target.value)} className="mt-1 min-h-11 w-full rounded-lg border border-stone-300 px-3.5 py-2.5 text-sm font-normal text-stone-950" />
          </label>
          {reauthenticationFields('email')}
          <button type="submit" disabled={emailUpdating || !newEmail.trim()} className="min-h-11 rounded-lg border border-stone-300 px-4 py-2.5 text-sm font-semibold text-stone-800 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-60">
            {emailUpdating ? t('student:profile.updatingEmail') : t('student:profile.changeEmail')}
          </button>
        </form>
      </section>

      <section className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 sm:p-5">
        <div>
          <h2 className="text-base font-bold text-stone-950">{t('student:profile.securityTitle')}</h2>
          <p className="mt-1 text-sm leading-5 text-stone-600">{t('student:profile.securityHint')}</p>
        </div>
        {passwordMessage && <p role={passwordMessage.ok ? 'status' : 'alert'} className={`rounded-lg border px-3 py-2.5 text-sm leading-5 ${passwordMessage.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-200 bg-red-50 text-red-900'}`}>{passwordMessage.text}</p>}

        <form onSubmit={handlePasswordChange} className="space-y-3">
          <label htmlFor="profile-new-password" className="block text-sm font-semibold text-stone-700">
            {t('auth:newPasswordLabel')}
            <div className="mt-1 flex gap-2">
              <input id="profile-new-password" type={passwordVisible ? 'text' : 'password'} autoComplete="new-password" minLength={8} required value={password} onChange={(event) => setPassword(event.target.value)} className="min-h-11 min-w-0 flex-1 rounded-lg border border-stone-300 px-3.5 py-2.5 text-sm font-normal text-stone-950" />
              <button type="button" aria-label={passwordVisible ? t('auth:hidePassword') : t('auth:showPassword')} aria-pressed={passwordVisible} onClick={() => setPasswordVisible((visible) => !visible)} className="min-h-11 min-w-11 rounded-lg border border-stone-300 px-3 text-xs font-semibold text-stone-700 hover:bg-stone-100 sm:text-sm">
                {passwordVisible ? t('auth:hidePassword') : t('auth:showPassword')}
              </button>
            </div>
          </label>
          <label htmlFor="profile-confirm-password" className="block text-sm font-semibold text-stone-700">
            {t('auth:confirmPasswordLabel')}
            <div className="mt-1 flex gap-2">
              <input id="profile-confirm-password" type={confirmPasswordVisible ? 'text' : 'password'} autoComplete="new-password" minLength={8} required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className="min-h-11 min-w-0 flex-1 rounded-lg border border-stone-300 px-3.5 py-2.5 text-sm font-normal text-stone-950" />
              <button type="button" aria-label={confirmPasswordVisible ? t('auth:hidePassword') : t('auth:showPassword')} aria-pressed={confirmPasswordVisible} onClick={() => setConfirmPasswordVisible((visible) => !visible)} className="min-h-11 min-w-11 rounded-lg border border-stone-300 px-3 text-xs font-semibold text-stone-700 hover:bg-stone-100 sm:text-sm">
                {confirmPasswordVisible ? t('auth:hidePassword') : t('auth:showPassword')}
              </button>
            </div>
          </label>
          {reauthenticationFields('password')}
          <button type="submit" disabled={passwordUpdating} className="min-h-11 rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-bold text-white hover:bg-emerald-900 disabled:cursor-wait disabled:opacity-60">
            {passwordUpdating ? t('student:profile.updatingPassword') : t('student:profile.changePassword')}
          </button>
        </form>

        <div className="border-t border-stone-100 pt-3">
          <p className="mb-2 text-sm text-stone-600">{t('student:profile.forgotPasswordHint')}</p>
          <button type="button" disabled={resettingPassword} onClick={handlePasswordReset} className="min-h-11 rounded-lg px-2 text-sm font-semibold text-emerald-900 underline-offset-2 hover:underline disabled:opacity-60">
            {resettingPassword ? t('auth:resetSending') : t('student:profile.resetPassword')}
          </button>
        </div>
      </section>

      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-200 bg-white p-4 sm:p-5">
        <div>
          <h2 className="text-base font-bold text-stone-950">{t('student:profile.preferencesTitle')}</h2>
          <p className="mt-1 text-sm text-stone-600">{t('student:profile.preferencesHint')}</p>
        </div>
        <DisplayPreferences />
      </section>

      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-200 bg-white p-4 sm:p-5">
        <div>
          <h2 className="text-base font-bold text-stone-950">{t('student:profile.sessionTitle')}</h2>
          <p className="mt-1 text-sm text-stone-600">{profile?.email || '—'}</p>
        </div>
        <button type="button" onClick={handleSignOut} className="min-h-11 w-full rounded-lg border border-red-300 px-4 py-2.5 text-sm font-semibold text-red-800 hover:bg-red-50 sm:w-auto">
          {t('common:signOut')}
        </button>
      </section>
    </div>
  );
}
