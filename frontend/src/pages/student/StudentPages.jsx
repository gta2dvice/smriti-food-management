import StudentMenuShortcuts from '../../components/student/StudentMenuShortcuts.jsx';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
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
import LoadingState from '../../components/common/LoadingState.jsx';
import { fetchPublicFoodPolls, fetchPublicMenu, fetchPublicShopWorkload, fetchPublicSurplusOffers, fetchStudentMenu, subscribeToMenuUpdates, voteFoodPoll } from '../../services/menuService.js';
import { fetchOrderQrToken } from '../../services/qrService.js';
import {
  cancelPendingCheckout,
  cancelStudentOrder,
  continueCheckoutPayment,
  findActiveStudentCheckout,
  fetchStudentOrders,
  fetchMyOrderQueueEstimates,
  initiateCheckoutAndPay,
  submitOrderRating,
  subscribeToOrdersRealtime,
  verifyOrderPayment
} from '../../services/orderService.js';
import { getQueueWaitRange, getStudentOrderProgress, hasStudentRatedOrder } from '../../lib/orderTracking.js';
import { getStudentOrderListState } from '../../lib/studentOrderListState.js';
import {
  clearPaymentCartSnapshot,
  clearPendingPaymentOrderId,
  getSmritiOrderIdFromReturn,
  readPaymentCartSnapshot,
  readPendingPaymentOrderId,
  savePendingPaymentOrderId
} from '../../lib/paymentReturn.js';
import { formatOrderToken } from '../../lib/orderToken.js';
import { isValidEmailAddress, normalizeEmailAddress } from '../../lib/accountManagement.js';
import { splitStudentOrdersByTab } from '../../lib/studentOrderViews.js';
import { getDemoMenuImage } from '../../lib/demoMenuImages.js';
import { ALL_ITEMS_CATEGORY_IMAGE, getStudentCategoryImage, sortStudentMenuItems } from '../../lib/studentMenuPresentation.js';
import { SmartFoodPairings, PopularCampusSection } from '../../components/student/StudentDiscoverySections.jsx';
import { addStudentFavorite, fetchStudentFavorites, removeStudentFavorite } from '../../services/studentFeatureService.js';
import { DEMO_WORKLOAD_SCENARIOS, getBudgetRecommendations, getPreparationEstimate, getQuickBreakRecommendations, withDemoPreparationTime } from '../../lib/studentRecommendations.js';
import { mapAuthError } from '../../lib/roles.js';
import { getStatusEnteredAt } from '../../lib/shopkeeperOperations.js';
import { useTheme } from '../../contexts/ThemeContext.jsx';

const LOCAL_DEMO_MODE = import.meta.env.DEV && import.meta.env.VITE_ENABLE_DEMO_DATA === 'true';

function isValidWorkloadCount(value) {
  return value !== null && value !== undefined && value !== '' && Number.isInteger(Number(value)) && Number(value) >= 0;
}

function LocationIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5 shrink-0 text-emerald-800" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" />
      <circle cx="12" cy="10" r="2.5" />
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
      <LocationIcon />
      <div className="ml-2 min-w-0">
        {shops.length === 1 ? (
          <p className="truncate text-sm font-semibold leading-5 text-stone-950">{getLocalizedText(selectedShop, 'name_en', 'name_hi', language)}</p>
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

const PAYMENT_VERIFY_RETRY_DELAYS_MS = [900, 1900];

function waitForPaymentRetry(delayMs) {
  return new Promise((resolve) => window.setTimeout(resolve, delayMs));
}

const SHOW_STUDENT_OFFERS = false;

function getAvailableStock(item) {
  if (!item?.is_available) return 0;
  return item.remaining_quantity ?? Number.POSITIVE_INFINITY;
}

function useStockLimits(cartItems, updateQuantity, items, surplusOffers) {
  const [cartAdjusted, setCartAdjusted] = useState(false);
  useEffect(() => {
    if (!items) return;
    for (const cartItem of cartItems) {
      let maximum;
      if (cartItem.surplus_offer_id) {
        if (!surplusOffers) continue;
        const offer = surplusOffers.find((entry) => entry.id === cartItem.surplus_offer_id);
        maximum = offer ? offer.remaining_quantity ?? Infinity : 0;
      } else {
        maximum = getAvailableStock(items.find((entry) => entry.id === cartItem.id));
      }
      if (cartItem.quantity > maximum) setCartAdjusted(true);
      if (cartItem.quantity > maximum || (cartItem.max_quantity ?? Infinity) !== maximum) {
        updateQuantity(cartItem.id, Math.min(cartItem.quantity, maximum), maximum);
      }
    }
  }, [cartItems, items, surplusOffers, updateQuantity]);

  return cartAdjusted;
}

export function StudentMenuPage({ publicMode = false }) {
  const { t, i18n } = useTranslation(['student', 'menu', 'orders', 'common']);
  const navigate = useNavigate();
  const location = useLocation();
  const { addItem, addItems, addSurplusItem, updateQuantity, items: cartItems, totals } = useCart();
  const { profile } = useAuth();
  const [shops, setShops] = useState([]);
  const [categories, setCategories] = useState([]);
  const [items, setItems] = useState([]);
  const [selectedShopId, setSelectedShopId] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoriesOpen, setCategoriesOpen] = useState(true);
  const [detailItem, setDetailItem] = useState(null);
  const [favoriteIds, setFavoriteIds] = useState([]);
  const [favoriteBusyId, setFavoriteBusyId] = useState('');
  const [favoriteMessage, setFavoriteMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [offersLoaded, setOffersLoaded] = useState(false);
  const [menuError, setMenuError] = useState(false);
  const [menuStale, setMenuStale] = useState(false);
  const [failedImageIds, setFailedImageIds] = useState(() => new Set());
  const [workloads, setWorkloads] = useState({});
  const [workloadUpdatedAt, setWorkloadUpdatedAt] = useState('');
  const [workloadStale, setWorkloadStale] = useState(false);
  const [workloadLoading, setWorkloadLoading] = useState(true);
  const [demoWorkloadScenario, setDemoWorkloadScenario] = useState('low');
  const [openFeature, setOpenFeature] = useState(null);
  const [quickBreakLimit, setQuickBreakLimit] = useState('any');
  const [budgetChoice, setBudgetChoice] = useState('none');
  const [customBudget, setCustomBudget] = useState('');
  const [foodPolls, setFoodPolls] = useState([]);
  const [voteErrorId, setVoteErrorId] = useState('');
  const [pollBusyId, setPollBusyId] = useState('');
  const [selectedPollOptions, setSelectedPollOptions] = useState({});
  const [surplusOffers, setSurplusOffers] = useState([]);
  const [surplusError, setSurplusError] = useState(false);
  const [surplusFeedback, setSurplusFeedback] = useState('');
  const isPublic = publicMode || !profile;
  const needsSurplusOffers = SHOW_STUDENT_OFFERS || cartItems.some((item) => item.surplus_offer_id);

  useEffect(() => {
    if (profile?.role !== ROLES.STUDENT || !profile.id) { setFavoriteIds([]); return undefined; }
    let alive = true;
    fetchStudentFavorites(profile.id).then(({ data, error }) => {
      if (alive) {
        setFavoriteIds(error ? [] : (data || []).map((entry) => entry.food_item_id));
        if (error) console.warn('[student-favorites] Could not load saved items', { code: error.code || 'UNKNOWN' });
      }
    }).catch(() => { if (alive) setFavoriteIds([]); });
    return () => { alive = false; };
  }, [profile?.id, profile?.role]);

  async function toggleFavorite(item) {
    if (profile?.role !== ROLES.STUDENT) {
      const returnTo = `${location.pathname}${location.search}${location.hash}`;
      saveAuthReturnPath(returnTo);
      navigate('/student/sign-in', { state: { from: returnTo } });
      return;
    }
    if (favoriteBusyId) return;
    setFavoriteBusyId(item.id);
    setFavoriteMessage('');
    try {
      const exists = favoriteIds.includes(item.id);
      const result = exists
        ? await removeStudentFavorite(profile.id, item.id)
        : await addStudentFavorite(profile.id, item.id);
      if (result.error) throw result.error;
      setFavoriteIds((current) => exists ? current.filter((id) => id !== item.id) : current.includes(item.id) ? current : [...current, item.id]);
      setFavoriteMessage(t(exists ? 'student:favorites.removed' : 'student:favorites.saved'));
    } catch {
      setFavoriteMessage(t('student:favorites.saveError'));
    } finally { setFavoriteBusyId(''); }
  }

  useEffect(() => {
    if (!detailItem) return undefined;
    const closeOnEscape = (event) => { if (event.key === 'Escape') setDetailItem(null); };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [detailItem]);

  useEffect(() => {
    const activateDiscovery = (event) => {
      const feature = event.detail;
      if (!['quickBreak', 'budget'].includes(feature)) return;
      setOpenFeature(feature);
      if (feature === 'quickBreak') { setBudgetChoice('none'); setCustomBudget(''); }
      if (feature === 'budget') setQuickBreakLimit('any');
      document.getElementById('student-menu')?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    };
    window.addEventListener('smriti:discovery-mode', activateDiscovery);
    const updateDemoWorkload = (event) => {
      if (['low', 'moderate', 'busy'].includes(event.detail)) setDemoWorkloadScenario(event.detail);
    };
    window.addEventListener('smriti:demo-workload', updateDemoWorkload);
    return () => {
      window.removeEventListener('smriti:discovery-mode', activateDiscovery);
      window.removeEventListener('smriti:demo-workload', updateDemoWorkload);
    };
  }, []);

  const loadMenu = useCallback(async () => {
    try {
      const res = isPublic ? await fetchPublicMenu() : await fetchStudentMenu();
      if (res.error && !res.stale) {
        setMenuError(true);
        setMenuStale(true);
        return;
      }
      setShops(res.shops);
      setCategories(res.categories);
      setItems(res.items);
      setFailedImageIds(new Set());
      setSelectedShopId((prev) => res.shops.some((shop) => shop.id === prev) ? prev : res.shops[0]?.id || '');
      setMenuError(false);
      setMenuStale(Boolean(res.stale));
    } catch (error) {
      console.error('[menu] Unexpected load failure', { name: error?.name || 'UnknownError' });
      setMenuError(true);
      setMenuStale(true);
    } finally {
      setLoading(false);
    }
  }, [isPublic]);

  useEffect(() => {
    loadMenu();
    if (isPublic) {
      const timer = window.setInterval(loadMenu, 120000);
      return () => window.clearInterval(timer);
    }
    return subscribeToMenuUpdates('student-menu-live', null, loadMenu);
  }, [isPublic, loadMenu]);

  const loadWorkload = useCallback(async () => {
    try {
      const result = await fetchPublicShopWorkload();
      if (result.data?.shops) {
        setWorkloads(Object.fromEntries(result.data.shops.map((shop) => [shop.shop_id, shop])));
        setWorkloadUpdatedAt(result.data.updated_at || '');
      }
      setWorkloadStale(Boolean(result.stale));
    } catch (error) {
      console.warn('[public-workload] Request failed', { name: error?.name || 'UnknownError' });
      setWorkloadStale(true);
    } finally {
      setWorkloadLoading(false);
    }
  }, []);

  useEffect(() => {
    loadWorkload();
    const timer = window.setInterval(loadWorkload, 45000);
    return () => window.clearInterval(timer);
  }, [loadWorkload]);

  const loadFoodPolls = useCallback(async () => {
    const result = await fetchPublicFoodPolls();
    if (!result.error) setFoodPolls(result.data);
  }, []);

  useEffect(() => {
    loadFoodPolls();
    const timer = window.setInterval(loadFoodPolls, 90000);
    return () => window.clearInterval(timer);
  }, [loadFoodPolls]);

  const loadSurplusOffers = useCallback(async () => {
    const result = await fetchPublicSurplusOffers();
    setSurplusError(Boolean(result.error && !result.stale));
    if ((!result.error || result.stale) && Array.isArray(result.data)) {
      setSurplusOffers(result.data);
      setOffersLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!needsSurplusOffers) return undefined;
    loadSurplusOffers();
    const timer = window.setInterval(loadSurplusOffers, 90000);
    return () => window.clearInterval(timer);
  }, [loadSurplusOffers, needsSurplusOffers]);

  const cartAdjusted = useStockLimits(cartItems, updateQuantity, loading || menuError ? null : items,
    offersLoaded && !surplusError ? surplusOffers : null);

  const visibleCategories = useMemo(
    () => categories.filter((c) => !selectedShopId || c.shop_id === selectedShopId),
    [categories, selectedShopId]
  );

  const categoryImages = useMemo(() => Object.fromEntries(visibleCategories.map((category) => [
    category.id,
    category.image_url || getStudentCategoryImage(category, items.filter((entry) => !selectedShopId || entry.shop_id === selectedShopId))
  ])), [items, selectedShopId, visibleCategories]);

  const activeCategoryIds = useMemo(
    () => new Set(visibleCategories.map((c) => c.id)),
    [visibleCategories]
  );

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matching = items.filter((item) => {
      if (selectedShopId && item.shop_id !== selectedShopId) return false;
      if (item.category_id && !activeCategoryIds.has(item.category_id)) return false;
      if (selectedCategoryId !== 'ALL' && item.category_id !== selectedCategoryId) return false;
      if (!q) return true;
      return matchesLocalizedSearch(item, ['name_en', 'name_hi', 'description_en', 'description_hi'], q);
    });
    return sortStudentMenuItems(matching, visibleCategories);
  }, [activeCategoryIds, items, searchQuery, selectedCategoryId, selectedShopId, visibleCategories]);

  const activeWorkload = workloads[selectedShopId] || null;
  const displayedWorkload = LOCAL_DEMO_MODE
    ? { ...DEMO_WORKLOAD_SCENARIOS[demoWorkloadScenario], is_demo_data: true }
    : activeWorkload;
  const workloadPreparingCount = Number(displayedWorkload?.prep_order_count);
  const workloadReadyCount = Number(displayedWorkload?.pickup_order_count);
  const workloadCountsAvailable = isValidWorkloadCount(displayedWorkload?.prep_order_count)
    && isValidWorkloadCount(displayedWorkload?.pickup_order_count);
  const recommendationWorkload = workloadCountsAvailable ? displayedWorkload : null;
  const recommendationItems = useMemo(() => filteredItems.filter((item) => {
    if (!item.is_available) return false;
    const stock = getAvailableStock(item);
    const inCart = cartItems.find((entry) => entry.id === item.id)?.quantity || 0;
    return stock === Number.POSITIVE_INFINITY || stock > inCart;
  }).map((item) => withDemoPreparationTime(item, LOCAL_DEMO_MODE)), [cartItems, filteredItems]);
  const discoveryMode = ['quickBreak', 'budget'].includes(openFeature) ? openFeature : 'menu';
  const budgetLimitPaise = budgetChoice === 'custom'
    ? (customBudget.trim() === '' ? null : Math.round(Number(customBudget) * 100))
    : ({ 3000: 3000, 5000: 5000, 10000: 10000, 15000: 15000 }[budgetChoice] ?? null);
  const validBudget = Number.isFinite(budgetLimitPaise) && budgetLimitPaise > 0;
  const quickBreakMatches = useMemo(
    () => quickBreakLimit === 'any' ? [] : getQuickBreakRecommendations(recommendationItems, quickBreakLimit, recommendationWorkload),
    [quickBreakLimit, recommendationItems, recommendationWorkload]
  );
  const visibleFoodPolls = foodPolls.filter((poll) => poll.is_open && Date.parse(poll.closes_at) > Date.now()
    && (!selectedShopId || poll.shop_id === selectedShopId));
  const visibleOffers = surplusOffers.filter((offer) => !selectedShopId || offer.shop_id === selectedShopId);
  const budgetRecommendations = useMemo(() => !validBudget ? { items: [], combinations: [] } : getBudgetRecommendations(
    recommendationItems,
    budgetLimitPaise,
    { cartTotalPaise: totals.subtotalPaise }
  ), [budgetLimitPaise, recommendationItems, totals.subtotalPaise, validBudget]);
  const menuGroups = useMemo(() => {
    if (discoveryMode === 'quickBreak' && quickBreakLimit !== 'any') {
      return [{ id: 'all', items: quickBreakMatches }];
    }
    if (discoveryMode === 'budget' && budgetChoice !== 'none' && validBudget) {
      return [{ id: 'all', items: budgetRecommendations.items }];
    }
    return [{ id: 'all', items: filteredItems }];
  }, [budgetChoice, budgetRecommendations.items, discoveryMode, filteredItems, quickBreakLimit, quickBreakMatches, validBudget]);
  const discoveryItems = menuGroups.flatMap((group) => group.items);
  const hasConfiguredPrepEstimates = useMemo(
    () => recommendationItems.some((item) => getPreparationEstimate(item, null)),
    [recommendationItems]
  );

  function updateQuickBreakLimit(value) {
    setQuickBreakLimit(value);
    setBudgetChoice('none');
    setCustomBudget('');
    setOpenFeature('quickBreak');
  }

  function updateBudgetChoice(value) {
    setBudgetChoice(value);
    setQuickBreakLimit('any');
    setOpenFeature('budget');
  }

  function handleAddSurplusOffer(offer) {
    const offerItem = {
      id: offer.food_item_id,
      food_item_id: offer.food_item_id,
      shop_id: offer.shop_id,
      name_en: offer.name_en,
      name_hi: offer.name_hi,
      description_en: offer.description_en,
      description_hi: offer.description_hi,
      price_paise: offer.discounted_price_paise,
      original_price_paise: offer.original_price_paise,
      image_url: offer.image_url,
      surplus_offer_id: offer.id
    };
    const added = addSurplusItem(offerItem, offer.remaining_quantity ?? Infinity, () => window.confirm(t('orders:cart.differentShopConfirm')));
    setSurplusFeedback(t(added ? 'student:offers.added' : 'student:offers.addFailed'));
  }

  function addSuggestedCombination(combination) {
    addItems(combination.items.map((item) => ({
      item,
      quantity: 1,
      maxQuantity: getAvailableStock(item)
    })), () => window.confirm(t('orders:cart.differentShopConfirm')));
  }

  async function handlePollVote(pollId) {
    const optionId = selectedPollOptions[pollId];
    if (!optionId || pollBusyId) return;
    if (profile?.role !== ROLES.STUDENT) {
      navigate('/student/sign-in', { state: { from: `${location.pathname}${location.search}` } });
      return;
    }
    setPollBusyId(pollId);
    setVoteErrorId('');
    try {
      const { error } = await voteFoodPoll(pollId, optionId);
      if (error) throw error;
      await loadFoodPolls();
    } catch (error) {
      console.warn('[food-poll-vote] Request failed', { code: error?.code || 'UNKNOWN' });
      setVoteErrorId(pollId);
    } finally {
      setPollBusyId('');
    }
  }

  const detailCartItem = detailItem ? cartItems.find((entry) => entry.id === detailItem.id) : null;
  const detailStock = detailItem ? getAvailableStock(detailItem) : 0;
  const detailQuantity = detailCartItem?.quantity || 0;
  const detailQuantityLimit = detailCartItem?.surplus_offer_id ? detailCartItem.max_quantity ?? Infinity : detailStock;
  const detailImage = detailItem && (detailItem.image_url && !failedImageIds.has(`${detailItem.id}:stored`)
    ? detailItem.image_url
    : (!failedImageIds.has(`${detailItem.id}:demo`) ? getDemoMenuImage(detailItem.name_en) : null));
  const detailEstimate = detailItem ? getPreparationEstimate(withDemoPreparationTime(detailItem, LOCAL_DEMO_MODE), recommendationWorkload) : null;

  return (
    <div className="w-full min-w-0 space-y-3 sm:space-y-4">
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-1">
          {shops.length > 1 && (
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
          )}
        </div>

        {!publicMode && <section className="student-workload min-w-0 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-emerald-950" aria-live="polite" aria-labelledby="live-workload-heading">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="live-workload-heading" className="text-sm font-bold leading-5">{t('student:smart.liveTitle')}</h2>
            {(!workloadLoading || LOCAL_DEMO_MODE) && workloadCountsAvailable && selectedShopId && (() => {
              const zero = workloadPreparingCount + workloadReadyCount === 0;
              const level = zero ? 'LESS_BUSY' : ['LESS_BUSY', 'MODERATE', 'VERY_BUSY'].includes(displayedWorkload.workload_level) ? displayedWorkload.workload_level : 'UNAVAILABLE';
              const tone = level === 'VERY_BUSY' ? 'border-red-300 bg-red-50 text-red-900' : level === 'MODERATE' ? 'border-amber-300 bg-amber-50 text-amber-950' : level === 'LESS_BUSY' ? 'border-emerald-300 bg-emerald-100 text-emerald-950' : 'border-stone-300 bg-stone-100 text-stone-800';
              const label = zero ? t('student:smart.zeroWorkload') : t(`student:smart.level.${level}`);
              return <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-xs font-semibold leading-4 ${tone}`}><span aria-hidden="true">●</span>{label}</span>;
            })()}
          </div>

          {workloadLoading && !LOCAL_DEMO_MODE ? <p className="mt-2 text-sm leading-5">{t('student:smart.loadingWorkload')}</p>
            : !selectedShopId ? <p className="mt-2 text-sm leading-5">{t('student:smart.noCanteenSelected')}</p>
              : !workloadCountsAvailable ? <p className="mt-2 text-sm leading-5">{t('student:smart.unavailable')}</p>
                : <dl className="mt-1 grid grid-cols-2 items-start gap-x-3 gap-y-1 md:grid-cols-[repeat(4,minmax(0,1fr))]">
                  <div className="min-w-0">
                    <dt className="text-xs leading-4 text-stone-700">{t('student:smart.estimatedWaitLabel')}</dt>
                    <dd className="mt-1 break-words text-xl font-bold leading-6 tabular-nums text-emerald-900">
                      {displayedWorkload.estimate_available === true && displayedWorkload.wait_min_minutes != null && displayedWorkload.wait_max_minutes != null
                        ? t('student:smart.waitRange', { min: formatNumber(displayedWorkload.wait_min_minutes, i18n.language), max: formatNumber(displayedWorkload.wait_max_minutes, i18n.language) })
                        : t('student:smart.waitUnavailable')}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-xs leading-4 text-stone-700">{t('student:smart.activeOrdersLabel')}</dt>
                    <dd className="mt-1 text-xl font-bold leading-6 tabular-nums text-emerald-900">{formatNumber(workloadPreparingCount + workloadReadyCount, i18n.language)}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-xs leading-4 text-stone-700">{t('student:smart.preparingCountLabel')}</dt>
                    <dd className="mt-1 text-xl font-bold leading-6 tabular-nums text-emerald-900">{formatNumber(workloadPreparingCount, i18n.language)}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-xs leading-4 text-stone-700">{t('student:smart.readyCountLabel')}</dt>
                    <dd className="mt-1 text-xl font-bold leading-6 tabular-nums text-emerald-900">{formatNumber(workloadReadyCount, i18n.language)}</dd>
                  </div>
                </dl>}

          {(LOCAL_DEMO_MODE && selectedShopId || !LOCAL_DEMO_MODE && workloadStale && activeWorkload) && (
            <div className="mt-2 flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-emerald-200 pt-2">
              {LOCAL_DEMO_MODE && selectedShopId
                ? <p className="text-xs font-bold leading-4 text-amber-900">{t('student:smart.demoData')}</p>
                : <p className="text-xs leading-4 text-stone-700">{t('student:smart.lastUpdatedWorkload')}</p>}
              {LOCAL_DEMO_MODE && selectedShopId && (
                <label className="flex min-w-0 items-center">
                  <span className="sr-only">{t('student:smart.scenarioLabel')}</span>
                  <select aria-label={t('student:smart.scenarioLabel')} value={demoWorkloadScenario} onChange={(event) => setDemoWorkloadScenario(event.target.value)} className="min-h-8 max-w-full rounded-lg border border-emerald-800 bg-white px-2 text-sm text-stone-950">
                    {['low', 'moderate', 'busy'].map((scenario) => <option key={scenario} value={scenario}>{t(`student:smart.scenario.${scenario}`)}</option>)}
                  </select>
                </label>
              )}
              {!LOCAL_DEMO_MODE && workloadUpdatedAt && <span className="sr-only">{t('student:smart.updated', { time: formatDateTimeIST(workloadUpdatedAt, i18n.language) })}</span>}
            </div>
          )}
        </section>}
      </div>
      {cartAdjusted && <p role="status" className="text-sm text-amber-900">{t('menu:scarcity.adjusted')}</p>}
      {favoriteMessage && <p role="status" className="text-sm text-stone-700">{favoriteMessage}</p>}

      {SHOW_STUDENT_OFFERS && openFeature === 'saveFood' && (
        <section id="student-feature-saveFood" aria-labelledby="savefood-heading" className="rounded-xl border border-amber-200 bg-amber-50/60 p-4 sm:p-5">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div><p className="text-xs font-bold uppercase tracking-wide text-amber-900">{t('student:offers.eyebrow')}</p><h2 id="savefood-heading" className="mt-1 text-lg font-bold text-stone-950 sm:text-xl">{t('student:offers.title')}</h2><p className="mt-1 text-sm leading-5 text-stone-700">{t('student:offers.description')}</p></div>
            <p className="text-sm font-semibold text-amber-950">{t('student:offers.sustainability')}</p>
          </div>
          {surplusFeedback && <p role="status" className="mt-3 text-sm font-medium text-stone-800">{surplusFeedback}</p>}
          {surplusError ? <p role="status" className="mt-3 text-sm text-stone-700">{t('student:offers.loadError')}</p> : visibleOffers.length === 0 ? <p className="mt-2 text-sm">{t('student:shortcuts.emptyOffers')}</p> : (
            <div tabIndex={0} role="region" aria-labelledby="savefood-heading"
              className="mt-3 grid max-h-[45vh] gap-3 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
              {visibleOffers.map((offer) => {
                const image = offer.image_url || getDemoMenuImage(offer.name_en);
                const currentQty = cartItems.find((cartItem) => cartItem.id === offer.food_item_id)?.quantity || 0;
                return <article key={offer.id} className="overflow-hidden rounded-xl border border-amber-200 bg-white">
                  {image && <img src={image} alt={getLocalizedText(offer, 'name_en', 'name_hi', i18n.language)} loading="lazy" decoding="async" className="aspect-[4/3] w-full object-cover" />}
                  <div className="p-4">
                    <h3 className="break-words font-bold text-stone-950">{getLocalizedText(offer, 'name_en', 'name_hi', i18n.language)}</h3>
                    {(offer.description_en || offer.description_hi) && <p className="mt-1 text-sm leading-5 text-stone-600">{getLocalizedText(offer, 'description_en', 'description_hi', i18n.language)}</p>}
                    <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1"><span className="text-lg font-extrabold text-emerald-900">{formatCurrencyPaise(offer.discounted_price_paise, i18n.language)}</span><span className="text-sm text-stone-500 line-through">{formatCurrencyPaise(offer.original_price_paise, i18n.language)}</span><span className="text-xs font-bold text-emerald-900">{t('student:offers.save', { amount: formatCurrencyPaise(offer.savings_paise, i18n.language) })}</span></div>
                    {offer.remaining_quantity != null && <p className="mt-2 text-sm font-semibold text-stone-700">{t('student:offers.quantityRemaining', { count: formatNumber(offer.remaining_quantity, i18n.language) })}</p>}
                    <p className="mt-1 text-xs text-stone-600">{t('student:offers.deadline', { time: formatDateTimeIST(offer.collection_deadline, i18n.language) })}</p>
                    <button type="button" onClick={() => handleAddSurplusOffer(offer)} className="mt-3 min-h-11 w-full rounded-lg bg-emerald-800 px-4 text-sm font-bold text-white">{currentQty > 0 ? t('student:offers.inCart', { count: formatNumber(currentQty, i18n.language) }) : t('orders:cart.addToCart')}</button>
                  </div>
                </article>;
              })}
            </div>
          )}
        </section>
      )}

      <section id="student-menu" className="scroll-mt-20 space-y-3">
        <div className="grid min-w-0 grid-cols-1 items-center gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-x-4">
          <h2 className="text-xl font-bold leading-7 tracking-tight text-stone-950 sm:text-2xl">{t('student:public.heading')}</h2>
          <StudentMenuShortcuts
            className="min-w-0 sm:flex-1"
            openFeature={openFeature}
            onToggle={(feature) => {
              if (openFeature === feature) {
                setOpenFeature(null);
                setQuickBreakLimit('any');
                setBudgetChoice('none');
                setCustomBudget('');
              } else if (feature === 'quickBreak') {
                setOpenFeature('quickBreak');
                setBudgetChoice('none');
                setCustomBudget('');
              } else if (feature === 'budget') {
                setOpenFeature('budget');
                setQuickBreakLimit('any');
              }
            }}
            quickBreakLimit={quickBreakLimit}
            setQuickBreakLimit={updateQuickBreakLimit}
            budgetChoice={budgetChoice}
            setBudgetChoice={updateBudgetChoice}
            customBudget={customBudget}
            setCustomBudget={setCustomBudget}
          />
        </div>
        {publicMode && <p className="min-w-0 max-w-xl text-xs leading-4 text-stone-600">{t('student:public.estimateNote')}</p>}

        <div className="flex min-w-0 items-center gap-2">
        <label className="relative block min-w-0 flex-1">
            <span className="sr-only">{t('menu:student.searchPlaceholder')}</span>
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-stone-500" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5" />
            </svg>
            <input
              id="student-menu-search"
              name="menuSearch"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('menu:student.searchPlaceholder')}
              className="min-h-12 w-full rounded-xl border border-stone-300 bg-white py-2 pl-11 pr-4 text-base text-stone-950 placeholder:text-stone-500 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-100"
            />
        </label>
        <button type="button" aria-label={t(`student:menu.${categoriesOpen ? 'hideCategories' : 'showCategories'}`)} aria-expanded={categoriesOpen} aria-controls="student-menu-categories" onClick={() => setCategoriesOpen((open) => !open)} className={`inline-flex min-h-12 min-w-12 shrink-0 items-center justify-center rounded-xl border ${categoriesOpen ? 'border-emerald-700 bg-emerald-50 text-emerald-900' : 'border-stone-300 bg-white text-stone-800'}`}>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M4 6h16M7 12h10M10 18h4" /><circle cx="16" cy="6" r="2" fill="currentColor" stroke="none" /><circle cx="9" cy="12" r="2" fill="currentColor" stroke="none" /></svg>
        </button>
        </div>

          {categoriesOpen && <div id="student-menu-categories" className="no-scrollbar flex max-w-full flex-nowrap gap-3 overflow-x-auto pb-2" role="group" aria-label={t('student:menu.categories')}>
            <button
              type="button"
              aria-pressed={selectedCategoryId === 'ALL'}
              onClick={() => setSelectedCategoryId('ALL')}
              className={`flex min-h-24 w-[4.5rem] shrink-0 flex-col items-center gap-1.5 rounded-xl py-1 text-xs font-semibold leading-4 ${
                selectedCategoryId === 'ALL'
                  ? 'text-emerald-900'
                  : 'text-stone-700 hover:text-stone-950'
              }`}
            >
              <span className={`h-16 w-16 overflow-hidden rounded-full border-2 bg-stone-100 ${selectedCategoryId === 'ALL' ? 'border-emerald-700 ring-2 ring-emerald-100' : 'border-stone-200'}`}>
                <img src={ALL_ITEMS_CATEGORY_IMAGE} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
              </span>
              <span className="max-w-full text-center">{t('menu:student.allCategories')}</span>
            </button>
            {visibleCategories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                aria-pressed={selectedCategoryId === cat.id}
                onClick={() => setSelectedCategoryId(cat.id)}
                className={`flex min-h-24 w-[4.5rem] shrink-0 flex-col items-center gap-1.5 rounded-xl py-1 text-xs font-semibold leading-4 ${
                  selectedCategoryId === cat.id
                    ? 'text-emerald-900'
                    : 'text-stone-700 hover:text-stone-950'
                }`}
              >
                <span className={`h-16 w-16 overflow-hidden rounded-full border-2 bg-stone-100 ${selectedCategoryId === cat.id ? 'border-emerald-700 ring-2 ring-emerald-100' : 'border-stone-200'}`}>
                  {categoryImages[cat.id] ? <img src={categoryImages[cat.id]} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" /> : <span className="flex h-full items-center justify-center text-xl text-emerald-800" aria-hidden="true">✦</span>}
                </span>
                <span className="max-w-full text-center">{getLocalizedText(cat, 'name_en', 'name_hi', i18n.language)}</span>
              </button>
            ))}
          </div>}

        {!loading && selectedShopId && <PopularCampusSection
          shopId={selectedShopId}
          items={items.filter((item) => item.shop_id === selectedShopId)}
          onAdd={(item) => addItem(item, () => window.confirm(t('orders:cart.differentShopConfirm')), getAvailableStock(item))}
        />}

        {menuStale && items.length > 0 && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-950">{t('student:public.staleMenu')}</p>}
        {loading ? (
          <LoadingState label={t('common:loading')} variant="menu" />
        ) : menuError && items.length === 0 ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-5 text-sm text-red-900">
            <p>{t('student:public.menuLoadError')}</p>
            <button type="button" onClick={loadMenu} className="inline-flex min-h-11 items-center justify-center rounded-lg border border-red-300 bg-white px-4 font-semibold text-red-900 hover:bg-red-100">{t('student:public.retry')}</button>
          </div>
        ) : shops.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">{t('student:menu.noShops')}</div>
        ) : discoveryItems.length === 0 ? (
          <div className="flex flex-col items-start gap-3 rounded-xl border border-stone-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
            <p className="text-sm leading-6 text-stone-700">
              {discoveryMode === 'quickBreak' && quickBreakLimit !== 'any'
                ? recommendationItems.length === 0 ? t('student:smart.noOrderableItems') : !hasConfiguredPrepEstimates ? t('student:smart.prepTimesUnavailable') : t('student:smart.noQuickItems')
                : discoveryMode === 'budget' && budgetChoice !== 'none'
                  ? budgetLimitPaise == null || !Number.isFinite(budgetLimitPaise) ? t('student:smart.enterBudget') : t('student:smart.noBudgetMatches')
                  : t('menu:student.noItems')}
            </p>
            {discoveryMode !== 'menu' && (
              <button
                type="button"
                onClick={() => { setOpenFeature(null); setQuickBreakLimit('any'); setBudgetChoice('none'); setCustomBudget(''); }}
                className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg bg-emerald-800 px-4 text-sm font-semibold text-white hover:bg-emerald-900"
              >
                {t('student:shortcuts.backToMenu')}
              </button>
            )}
            {(searchQuery || selectedCategoryId !== 'ALL') && (
              <button
                type="button"
                onClick={() => { setSearchQuery(''); setSelectedCategoryId('ALL'); }}
                className="inline-flex min-h-11 items-center justify-center rounded-lg border border-stone-300 px-4 text-sm font-semibold text-stone-800 hover:bg-stone-100"
              >
                {t('student:public.clearFilters')}
              </button>
            )}
          </div>
        ) : (
          menuGroups.map((group) => (
            <div key={group.id} className="space-y-3">
              <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            {group.items.map((item) => {
              const availableStock = getAvailableStock(item);
              const isOrderable = availableStock > 0;
              const name = getLocalizedText(item, 'name_en', 'name_hi', i18n.language);
              const selected = cartItems.find((entry) => entry.id === item.id);
              const recommendationItem = recommendationItems.find((entry) => entry.id === item.id) || item;
              const prepEstimate = getPreparationEstimate(recommendationItem, recommendationWorkload);
              const quantity = selected?.quantity || 0;
              const quantityLimit = selected?.surplus_offer_id
                ? (selected.max_quantity ?? Infinity)
                : (availableStock);
              const demoImageUrl = getDemoMenuImage(item.name_en);
              const storedImageFailed = failedImageIds.has(`${item.id}:stored`);
              const demoImageFailed = failedImageIds.has(`${item.id}:demo`);
              const imageKind = item.image_url && !storedImageFailed ? 'stored' : 'demo';
              const imageUrl = imageKind === 'stored' ? item.image_url : (!demoImageFailed ? demoImageUrl : null);

              const favorite = favoriteIds.includes(item.id);
              return <article key={item.id} className={`student-food-card flex h-full min-w-0 flex-col overflow-hidden rounded-2xl border bg-white shadow-xs ${isOrderable ? 'border-stone-200' : 'border-stone-200'}`}>
                <div className="relative">
                  <button type="button" onClick={() => setDetailItem(item)} aria-label={name} className="block aspect-[4/3] w-full overflow-hidden bg-stone-100 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-700">
                    {imageUrl ? <img src={imageUrl} alt="" loading="lazy" decoding="async" width="640" height="480" onError={() => setFailedImageIds((previous) => new Set(previous).add(`${item.id}:${imageKind}`))} className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center text-emerald-900"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-9 w-9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><path d="M6 4v6m-2-6v3a2 2 0 0 0 4 0V4m-2 5v11M15 4v16m0-16c3 2 4 5 4 8h-4" /></svg></div>}
                  </button>
                  <button type="button" onClick={() => { void toggleFavorite(item); }} disabled={favoriteBusyId === item.id} aria-pressed={favorite} aria-label={t(favorite ? 'student:favorites.remove' : 'student:favorites.save', { name })} className="absolute right-2 top-2 inline-flex min-h-10 min-w-10 items-center justify-center rounded-full border border-white/70 bg-white/95 text-emerald-800 shadow-sm hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 disabled:opacity-60">
                    <svg aria-hidden="true" viewBox="0 0 24 24" fill={favorite ? 'currentColor' : 'none'} className="h-5 w-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M20.8 8.8c0 5.1-8.8 11-8.8 11s-8.8-5.9-8.8-11a4.7 4.7 0 0 1 8.8-2.1 4.7 4.7 0 0 1 8.8 2.1Z" /></svg>
                  </button>
                </div>
                <div className="flex min-w-0 flex-1 flex-col p-3 sm:p-3.5">
                  <div className="flex min-w-0 items-start justify-between gap-2">
                    <button type="button" onClick={() => setDetailItem(item)} className="min-w-0 break-words text-left text-sm font-bold leading-5 text-stone-950 hover:text-emerald-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 sm:text-base">{name}</button>
                    <span className="shrink-0 text-base font-extrabold leading-5 tabular-nums text-emerald-900 sm:text-lg">{selected?.surplus_offer_id ? formatCurrencyPaise(selected.price_paise, i18n.language) : formatCurrencyPaise(item.price_paise, i18n.language)}</span>
                  </div>
                  <div className="mt-1 flex min-h-5 min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                    {prepEstimate && <span className="text-xs leading-4 text-stone-600">{prepEstimate.queueUnavailable ? t('student:smart.basePrepEstimate', { minutes: formatNumber(prepEstimate.min, i18n.language) }) : t('student:smart.estimateRange', { min: formatNumber(prepEstimate.min, i18n.language), max: formatNumber(prepEstimate.max, i18n.language) })}</span>}
                    {recommendationItem.demo_prep_estimate && <span className="text-[11px] font-semibold leading-4 text-amber-900">{t('student:smart.demoPrepEstimate')}</span>}
                    {typeof item.is_vegetarian === 'boolean' && <span className="inline-flex items-center gap-1 text-xs leading-4 text-stone-600"><span aria-hidden="true" className={`inline-block h-2.5 w-2.5 rounded-sm border-2 ${item.is_vegetarian ? 'border-emerald-700 bg-emerald-600' : 'border-red-700 bg-red-600'}`} />{item.is_vegetarian ? t('menu:student.vegetarian') : t('menu:student.nonVegetarian')}</span>}
                    {!isOrderable && <span className="text-xs font-semibold leading-4 text-red-800">{item.remaining_quantity === 0 ? t('menu:scarcity.soldOut') : t('menu:student.unavailableTag')}</span>}
                    {isOrderable && availableStock <= 3 && <span className="text-xs font-semibold leading-4 text-amber-800">{availableStock === 1 ? t('menu:scarcity.last') : t('menu:scarcity.only', { count: availableStock })}</span>}
                  </div>
                  <div className="mt-auto flex justify-end pt-2">
                    {quantity === 0 ? <button type="button" disabled={!isOrderable} onClick={() => addItem(item, () => window.confirm(t('orders:cart.differentShopConfirm')), availableStock)} className="min-h-10 min-w-16 rounded-lg bg-emerald-800 px-3 text-sm font-bold text-white hover:bg-emerald-900 disabled:cursor-not-allowed disabled:bg-stone-200 disabled:text-stone-600">{t('orders:cart.addToCart')}</button>
                      : (isOrderable || selected?.surplus_offer_id) && <div className="flex min-h-10 items-center overflow-hidden rounded-lg border border-emerald-800" aria-label={t('orders:cart.quantitySelector', { name })}>
                        <button type="button" aria-label={t('orders:cart.decreaseQuantity', { name })} onClick={() => updateQuantity(item.id, quantity - 1, quantityLimit)} className="min-h-10 min-w-10 px-2 text-lg font-semibold text-emerald-950 hover:bg-emerald-50">−</button>
                        <span aria-live="polite" className="min-w-6 px-1 text-center text-sm font-bold tabular-nums text-stone-950">{quantity}</span>
                        <button type="button" aria-label={t('orders:cart.increaseQuantity', { name })} disabled={quantity >= quantityLimit} onClick={() => updateQuantity(item.id, quantity + 1, quantityLimit)} className="min-h-10 min-w-10 px-2 text-lg font-semibold text-emerald-950 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:text-stone-400">+</button>
                      </div>}
                  </div>
                </div>
              </article>;
            })}
              </div>
            </div>
          ))
        )}
        {discoveryMode === 'budget' && budgetChoice !== 'none' && validBudget && budgetRecommendations.combinations.length > 0 && (
          <section className="border-t border-stone-200 pt-4" aria-label={t('student:smart.budgetCombinationsTitle')}>
            <h3 className="text-sm font-semibold text-stone-800">{t('student:smart.budgetCombinationsTitle')}</h3>
            <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
              {budgetRecommendations.combinations.map((combo) => <article key={combo.items.map((item) => item.id).join(':')} className="flex min-w-[17rem] items-center justify-between gap-3 rounded-lg border border-stone-200 bg-white p-3">
                <div className="min-w-0"><p className="break-words text-sm font-semibold text-stone-950">{combo.items.map((item) => getLocalizedText(item, 'name_en', 'name_hi', i18n.language)).join(' + ')}</p><p className="mt-1 text-sm font-bold text-emerald-900">{formatCurrencyPaise(combo.totalPaise, i18n.language)}</p></div>
                <button type="button" onClick={() => addSuggestedCombination(combo)} className="min-h-11 shrink-0 rounded-lg bg-emerald-800 px-3 text-sm font-semibold text-white">{t('student:smart.addCombo')}</button>
              </article>)}
            </div>
          </section>
        )}
      </section>

      {visibleFoodPolls.length > 0 && (
        <section className="rounded-xl border border-stone-200 bg-white p-4 sm:p-5">
          <h2 className="text-base font-bold text-stone-950 sm:text-lg">{t('student:polls.title')}</h2>
          <p className="mt-1 text-sm leading-5 text-stone-600">{t('student:polls.description')}</p>
            <div className="mt-3 grid gap-3 lg:grid-cols-2">
              {visibleFoodPolls.map((poll) => {
                const voted = Boolean(poll.my_vote_option_id);
                const selectedOption = selectedPollOptions[poll.id] || '';
                return <article key={poll.id} className="rounded-lg border border-stone-200 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h3 className="font-bold leading-6 text-stone-950">{getLocalizedText(poll, 'question_en', 'question_hi', i18n.language)}</h3>
                    <span className="shrink-0 rounded-full bg-stone-100 px-2.5 py-1 text-xs font-semibold text-stone-700">{t('student:polls.voteCount', { count: formatNumber(poll.total_votes || 0, i18n.language) })}</span>
                  </div>
                  <ul className="mt-3 space-y-2">
                    {(poll.options || []).map((option) => {
                      const count = Number(option.votes || 0);
                      const percentage = poll.total_votes ? Math.round(count * 100 / poll.total_votes) : 0;
                      return <li key={option.id}>
                        <label className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 ${selectedOption === option.id && !voted ? 'border-emerald-700 bg-emerald-50' : 'border-stone-200'}`}>
                          <input type="radio" id={`poll-${poll.id}-option-${option.id}`} name={`poll-${poll.id}`} value={option.id} disabled={voted || pollBusyId === poll.id || profile?.role === ROLES.STUDENT && !poll.is_open} checked={voted ? poll.my_vote_option_id === option.id : selectedOption === option.id} onChange={() => setSelectedPollOptions((previous) => ({ ...previous, [poll.id]: option.id }))} className="h-4 w-4 accent-emerald-800" />
                          <span className="min-w-0 flex-1 break-words text-sm font-medium text-stone-900">{getLocalizedText(option, 'name_en', 'name_hi', i18n.language)}</span>
                          {(voted || !poll.is_open) && <span className="shrink-0 text-xs font-semibold text-stone-600">{formatNumber(count, i18n.language)} · {formatNumber(percentage, i18n.language)}%</span>}
                        </label>
                      </li>;
                    })}
                  </ul>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    {profile?.role === ROLES.STUDENT ? <button type="button" disabled={!poll.is_open || voted || !selectedOption || pollBusyId === poll.id} onClick={() => handlePollVote(poll.id)} className="min-h-11 rounded-lg bg-emerald-800 px-4 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">{pollBusyId === poll.id ? t('common:saving') : voted ? t('student:polls.voted') : t('student:polls.vote')}</button> : <button type="button" onClick={() => navigate('/student/sign-in', { state: { from: `${location.pathname}${location.search}` } })} className="min-h-11 rounded-lg border border-emerald-800 px-4 text-sm font-semibold text-emerald-900">{t('student:polls.signInToVote')}</button>}
                    {poll.closes_at && <span className="text-xs text-stone-600">{t('student:polls.closes', { time: formatDateTimeIST(poll.closes_at, i18n.language) })}</span>}
                  </div>
                  {voteErrorId === poll.id && <p role="status" className="mt-2 text-sm text-stone-700">{t('student:polls.voteError')}</p>}
                  <p className="mt-2 text-xs leading-5 text-stone-600">{t('student:polls.noPromise')}</p>
                </article>;
              })}
            </div>
        </section>
      )}

      {detailItem && <div className="fixed inset-0 z-50 flex items-end justify-center bg-stone-950/55 p-0 sm:items-center sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setDetailItem(null); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="food-detail-title" className="max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-t-3xl border border-stone-200 bg-white shadow-2xl sm:rounded-2xl">
          <div className="flex items-center justify-between gap-3 p-4 pb-3">
            <h2 id="food-detail-title" className="min-w-0 break-words text-lg font-bold text-stone-950">{getLocalizedText(detailItem, 'name_en', 'name_hi', i18n.language)}</h2>
            <button type="button" onClick={() => { void toggleFavorite(detailItem); }} disabled={favoriteBusyId === detailItem.id} aria-pressed={favoriteIds.includes(detailItem.id)} aria-label={t(favoriteIds.includes(detailItem.id) ? 'student:favorites.remove' : 'student:favorites.save', { name: getLocalizedText(detailItem, 'name_en', 'name_hi', i18n.language) })} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-stone-300 text-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700">
              <svg aria-hidden="true" viewBox="0 0 24 24" fill={favoriteIds.includes(detailItem.id) ? 'currentColor' : 'none'} className="h-5 w-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M20.8 8.8c0 5.1-8.8 11-8.8 11s-8.8-5.9-8.8-11a4.7 4.7 0 0 1 8.8-2.1 4.7 4.7 0 0 1 8.8 2.1Z" /></svg>
            </button>
            <button type="button" aria-label={t('common:close')} onClick={() => setDetailItem(null)} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-stone-300 text-xl text-stone-700 hover:bg-stone-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700">×</button>
          </div>
          {detailImage && <img src={detailImage} alt={getLocalizedText(detailItem, 'name_en', 'name_hi', i18n.language)} loading="eager" decoding="async" className="aspect-[4/3] max-h-[42vh] w-full object-cover" />}
          <div className="space-y-3 p-4 sm:p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-xl font-extrabold text-emerald-900">{detailCartItem?.surplus_offer_id ? formatCurrencyPaise(detailCartItem.price_paise, i18n.language) : formatCurrencyPaise(detailItem.price_paise, i18n.language)}</p>
              {detailEstimate && <p className="text-sm text-stone-600">{detailEstimate.queueUnavailable ? t('student:smart.basePrepEstimate', { minutes: formatNumber(detailEstimate.min, i18n.language) }) : t('student:smart.estimateRange', { min: formatNumber(detailEstimate.min, i18n.language), max: formatNumber(detailEstimate.max, i18n.language) })}</p>}
            </div>
            {(detailItem.description_en || detailItem.description_hi) && <p className="break-words text-sm leading-6 text-stone-700">{getLocalizedText(detailItem, 'description_en', 'description_hi', i18n.language)}</p>}
            {typeof detailItem.is_vegetarian === 'boolean' && <p className="inline-flex items-center gap-2 text-sm font-medium text-stone-700"><span aria-hidden="true" className={`inline-block h-3 w-3 rounded-sm border-2 ${detailItem.is_vegetarian ? 'border-emerald-700 bg-emerald-600' : 'border-red-700 bg-red-600'}`} />{detailItem.is_vegetarian ? t('menu:student.vegetarian') : t('menu:student.nonVegetarian')}</p>}
            {!detailStock && !detailCartItem?.surplus_offer_id && <p className="text-sm font-semibold text-red-800">{detailItem.remaining_quantity === 0 ? t('menu:scarcity.soldOut') : t('menu:student.unavailableTag')}</p>}
            {detailStock > 0 && detailStock <= 3
              ? <p className="text-sm font-semibold text-amber-800">{detailStock === 1 ? t('menu:scarcity.last') : t('menu:scarcity.only', { count: detailStock })}</p>
              : detailStock > 3 && <p className="text-sm font-semibold text-emerald-800">{t('menu:student.availableTag')}</p>}
            <SmartFoodPairings
              mode="detail"
              anchorItems={[detailItem]}
              items={items.filter((item) => item.shop_id === detailItem.shop_id)}
              cartItems={cartItems}
              onAddItem={(item) => addItem(item, () => window.confirm(t('orders:cart.differentShopConfirm')), getAvailableStock(item))}
              onAddCombination={(selections) => addItems(selections.map((selection) => ({ ...selection, maxQuantity: getAvailableStock(selection.item) })), () => window.confirm(t('orders:cart.differentShopConfirm')))}
            />
            <div className="flex justify-end pt-1">
              {detailQuantity === 0 ? <button type="button" disabled={detailStock <= 0} onClick={() => addItem(detailItem, () => window.confirm(t('orders:cart.differentShopConfirm')), detailStock)} className="min-h-11 rounded-lg bg-emerald-800 px-5 text-sm font-bold text-white hover:bg-emerald-900 disabled:bg-stone-200 disabled:text-stone-600">{t('orders:cart.addToCart')}</button>
                : <div className="flex min-h-11 items-center overflow-hidden rounded-lg border border-emerald-800" aria-label={t('orders:cart.quantitySelector', { name: getLocalizedText(detailItem, 'name_en', 'name_hi', i18n.language) })}>
                  <button type="button" aria-label={t('orders:cart.decreaseQuantity', { name: getLocalizedText(detailItem, 'name_en', 'name_hi', i18n.language) })} onClick={() => updateQuantity(detailItem.id, detailQuantity - 1, detailQuantityLimit)} className="min-h-11 min-w-11 text-lg font-semibold text-emerald-950 hover:bg-emerald-50">−</button>
                  <span className="min-w-8 text-center font-bold tabular-nums">{detailQuantity}</span>
                  <button type="button" aria-label={t('orders:cart.increaseQuantity', { name: getLocalizedText(detailItem, 'name_en', 'name_hi', i18n.language) })} disabled={detailQuantity >= detailQuantityLimit} onClick={() => updateQuantity(detailItem.id, detailQuantity + 1, detailQuantityLimit)} className="min-h-11 min-w-11 text-lg font-semibold text-emerald-950 hover:bg-emerald-50 disabled:text-stone-400">+</button>
                </div>}
            </div>
          </div>
        </section>
      </div>}

    </div>
  );
}

export function StudentCartPage() {
  const { t, i18n } = useTranslation(['student', 'orders', 'common', 'menu']);
  const { shopId, items, totals, updateQuantity, removeItem, addItem } = useCart();
  const [catalog, setCatalog] = useState(null);
  const hasCart = items.length > 0;
  useEffect(() => {
    if (!hasCart) return;
    let active = true;
    let timer;
    async function refresh() {
      try {
        const [menu, offers] = await Promise.all([fetchPublicMenu(), fetchPublicSurplusOffers()]);
        if (active && !menu.error) setCatalog({ items: menu.items, shops: menu.shops, offers: offers.error ? null : offers.data });
      } finally {
        if (active) timer = window.setTimeout(refresh, 15000);
      }
    }
    refresh();
    return () => { active = false; window.clearTimeout(timer); };
  }, [hasCart]);
  const cartAdjusted = useStockLimits(items, updateQuantity, catalog?.items, catalog?.offers);
  const { profile } = useAuth();
  const [instructions, setInstructions] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const navigate = useNavigate();
  const checkoutRequestInFlightRef = useRef(false);
  const handleCheckout = useCallback(async () => {
    if (checkoutRequestInFlightRef.current) return;
    if (!shopId || items.length === 0) return;
    if (profile?.role !== ROLES.STUDENT) {
      saveAuthReturnPath('/cart');
      navigate('/student/sign-in', { state: { from: '/cart' } });
      return;
    }
    checkoutRequestInFlightRef.current = true;
    setErrorMsg('');
    setSubmitting(true);

    try {
      const existing = await findActiveStudentCheckout(profile.id);
      if (existing.error) {
        setErrorMsg(t('orders:cart.checkoutStatusUnavailable'));
        return;
      }
      // Reuse the prepared server recovery path to verify and close any old
      // payable session before creating checkout from the current cart.
      // The backend keeps the old order if its payment is pending or unknown.
      if (!existing.data?.id) clearPendingPaymentOrderId();
      const result = await initiateCheckoutAndPay({
        shopId,
        items,
        specialInstructions: instructions,
        studentId: profile.id,
        replaceOrderId: existing.data?.id || ''
      });
      if (result?.error) {
        const statusUnresolved = ['CHECKOUT_STILL_PAYABLE', 'CHECKOUT_RECOVERY_PENDING', 'PAYMENT_STATUS_UNAVAILABLE']
          .includes(result.data?.error);
        setErrorMsg(t(statusUnresolved
          ? 'orders:cart.checkoutTemporarilyUnavailable'
          : 'orders:cart.checkoutFailed'));
        return;
      }
      if (result?.data?.existing_order && result.data.order_id) {
        if (result.data.payment_status === 'PAID') {
          navigate(`/student/orders?smriti_order_id=${encodeURIComponent(result.data.order_id)}`);
          return;
        }
        setErrorMsg(t('orders:cart.checkoutTemporarilyUnavailable'));
        return;
      }
      // Cashfree owns the redirect while checkout is open. If the student backs
      // out, leave them on this cart with every item intact. A successful return
      // still uses the existing verified-payment callback to My Orders.
    } catch {
      setErrorMsg(t('orders:cart.checkoutTemporarilyUnavailable'));
    } finally {
      checkoutRequestInFlightRef.current = false;
      setSubmitting(false);
    }
  }, [shopId, items, profile, navigate, instructions, t]);

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {cartAdjusted && <p role="status" className="text-sm text-amber-900">{t('menu:scarcity.adjusted')}</p>}
      <div className="px-1 py-1">
        <h2 className="text-xl font-bold text-slate-900">{t('student:cart.title')}</h2>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          <p>{errorMsg}</p>
        </div>
      )}

      {items.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          {t('student:cart.empty')}
        </div>
      ) : (
        <>
          <div className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            {items.map((item) => (
              <div key={item.id} className="grid min-w-0 gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-stone-100 sm:h-20 sm:w-20">
                    {(item.image_url || getDemoMenuImage(item.name_en)) ? <img src={item.image_url || getDemoMenuImage(item.name_en)} alt="" loading="lazy" className="h-full w-full object-cover" /> : <span aria-hidden="true" className="flex h-full items-center justify-center text-2xl text-emerald-900">◌</span>}
                  </div>
                  <div className="min-w-0">
                  <p className="font-bold text-slate-900">
                    {getLocalizedText(item, 'name_en', 'name_hi', i18n.language)}
                  </p>
                  <p className="text-sm text-slate-600">
                    {formatCurrencyPaise(item.price_paise, i18n.language)}
                  </p>
                  {Number.isFinite(item.max_quantity) && item.max_quantity < 10 && <p className="mt-1 text-sm font-medium text-slate-700">{t('menu:student.stockRemaining', { count: item.max_quantity })}</p>}
                  </div>
                </div>

                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 sm:justify-end">
                  <div className="flex items-center rounded-lg border border-slate-300">
                    <button
                      type="button"
                      aria-label={t('orders:cart.decreaseQuantity', { name: getLocalizedText(item, 'name_en', 'name_hi', i18n.language) })}
                      onClick={() => updateQuantity(item.id, item.quantity - 1)}
                      className="min-h-11 min-w-11 px-3 text-lg font-semibold text-slate-900 hover:bg-slate-100"
                    >
                      −
                    </button>
                    <span className="min-w-8 px-2 text-center text-base font-bold tabular-nums">{item.quantity}</span>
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

                  <span className="min-w-16 text-right text-base font-bold tabular-nums text-slate-900">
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

          {catalog?.items?.length > 0 && <div className="rounded-xl border border-stone-200 bg-white p-4 shadow-xs">
            <SmartFoodPairings
              mode="cart"
              anchorItems={items}
              items={catalog.items.filter((item) => item.shop_id === shopId)}
              cartItems={items}
              cartTotalPaise={totals.totalPaise}
              onAddItem={(item) => addItem(item, () => window.confirm(t('orders:cart.differentShopConfirm')), getAvailableStock(item))}
            />
          </div>}

          <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            {catalog?.shops?.find((shop) => shop.id === shopId) && <div className="border-b border-slate-200 pb-4">
              <p className="text-xs font-bold uppercase tracking-wide text-emerald-900">{t('student:cart.selfPickup')}</p>
              <p className="mt-1 font-semibold text-stone-950">{getLocalizedText(catalog.shops.find((shop) => shop.id === shopId), 'name_en', 'name_hi', i18n.language)}</p>
            </div>}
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
            <div className="flex justify-between border-t border-slate-200 pt-3 text-lg font-extrabold text-slate-900">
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

function OrderStageIcon({ stage }) {
  const paths = {
    confirmed: <path d="m5 12 4 4L19 6" />,
    preparing: <><path d="M4 10h16l-1.5 10h-13L4 10Z" /><path d="M7 6h10M9 3h6" /></>,
    ready: <><path d="M5 9h14l-1 11H6L5 9Z" /><path d="M9 9V7a3 3 0 0 1 6 0v2" /></>,
    collected: <><path d="m3 12 4 4 6-7" /><path d="m11 16 3 3 7-9" /></>
  };
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-4 w-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{paths[stage]}</svg>;
}

function StudentOrderTimer({ order, progress, rangeKey, t, language }) {
  const [now, setNow] = useState(() => Date.now());
  const needsClock = progress === 'preparing' || (progress === 'queue' && !rangeKey);
  useEffect(() => {
    if (!needsClock) return undefined;
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, [needsClock]);

  if (progress === 'ready') {
    return <div className="flex h-28 w-28 shrink-0 flex-col items-center justify-center gap-1 rounded-full border-4 border-emerald-600 bg-emerald-50 text-center text-emerald-900" aria-label={t('orders:student.readyForPickup')}>
      <OrderStageIcon stage="ready" />
      <span className="px-2 text-xs font-bold leading-4">{t('orders:student.stages.ready')}</span>
    </div>;
  }
  if (!['queue', 'preparing'].includes(progress)) return null;

  const preparingAt = getStatusEnteredAt(order, 'PREPARING');
  const confirmedAt = getStatusEnteredAt(order, 'NEW') || order.payment_verified_at;
  const start = Date.parse((progress === 'preparing' ? preparingAt || confirmedAt : confirmedAt) || '');
  const isQueueEstimate = progress === 'queue' && Boolean(rangeKey);
  if (!isQueueEstimate && !Number.isFinite(start)) return null;
  const elapsedSeconds = Number.isFinite(start) ? Math.max(0, Math.floor((now - start) / 1000)) : 0;
  const minutes = String(Math.floor(elapsedSeconds / 60)).padStart(2, '0');
  const seconds = String(elapsedSeconds % 60).padStart(2, '0');
  const elapsed = `${minutes}:${seconds}`;
  const display = isQueueEstimate ? t(`orders:student.waitRanges.${rangeKey}`)
    : language === 'hi' ? elapsed.replace(/\d/g, (digit) => '०१२३४५६७८९'[Number(digit)]) : elapsed;
  const label = isQueueEstimate ? t('orders:student.estimatedWaitShort')
    : t(progress === 'preparing' && preparingAt ? 'orders:student.preparationElapsed' : 'orders:student.confirmationElapsed');

  return <div role={isQueueEstimate ? 'img' : 'timer'} aria-label={`${label}: ${display}`} className="flex h-28 w-28 shrink-0 flex-col items-center justify-center rounded-full border-4 border-emerald-600 bg-emerald-50 px-2 text-center">
    <span className={`${isQueueEstimate ? 'text-base leading-5' : 'text-xl leading-7'} font-extrabold tabular-nums text-stone-950`}>{display}</span>
    <span className="mt-1 text-[11px] font-semibold leading-4 text-stone-700">{label}</span>
  </div>;
}

function StudentOrderProgress({ order, aheadCount, queueError, t, language }) {
  const progress = getStudentOrderProgress(order);
  if (!progress) return null;

  const progressIndexes = { queue: 0, preparing: 1, ready: 2, collected: 3 };
  const currentIndex = progressIndexes[progress];
  const stages = ['confirmed', 'preparing', 'ready', 'collected'];
  const rangeKey = Number.isFinite(aheadCount) ? getQueueWaitRange(aheadCount) : null;
  const hasQueueEstimate = progress === 'queue' && Boolean(rangeKey);

  return (
    <section className="space-y-4 border-y border-stone-200 py-4" aria-label={t('orders:student.orderProgress')}>
      <div className="flex items-center gap-4">
        <StudentOrderTimer order={order} progress={progress} rangeKey={rangeKey} t={t} language={language} />
        <div className="min-w-0">
          <h3 className="text-base font-bold leading-6 text-stone-950">{t(`orders:student.statusHeadings.${progress}`)}</h3>
          <p className="mt-1 text-sm leading-5 text-stone-700">{t(`orders:student.progress.${progress}`)}</p>
        </div>
      </div>
      <ol className="grid grid-cols-4 gap-1" aria-label={t('orders:student.orderProgress')}>
        {stages.map((stage, index) => {
          const isComplete = index < currentIndex;
          const isCurrent = index === currentIndex;
          return (
            <li key={stage} aria-current={isCurrent ? 'step' : undefined} className="relative min-w-0 text-center">
              {index < stages.length - 1 && <span aria-hidden="true" className={`absolute left-[calc(50%+1.1rem)] top-[0.95rem] h-0.5 w-[calc(100%-2.2rem)] ${isComplete ? 'bg-emerald-600' : 'bg-stone-200'}`} />}
              <span className={`relative z-10 mx-auto flex h-8 w-8 items-center justify-center rounded-full ${isComplete || isCurrent ? 'bg-emerald-800 text-white' : 'bg-stone-100 text-stone-600'}`}>
                <OrderStageIcon stage={stage} />
              </span>
              <span className={`mt-1.5 block break-words text-xs leading-4 ${isCurrent ? 'font-bold text-emerald-900' : 'text-stone-600'}`}>
                {t(`orders:student.stages.${stage}`)}
              </span>
            </li>
          );
        })}
      </ol>
      {!hasQueueEstimate && queueError && progress === 'queue' && (
        <p className="text-sm leading-5 text-stone-600">{t('orders:student.queueUnavailable')}</p>
      )}
      {progress === 'queue' && aheadCount >= 5 && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm leading-5 text-amber-950">
          {t('orders:student.busyMessage', { count: formatNumber(aheadCount, language) })}
        </p>
      )}
      {hasQueueEstimate && <p className="text-xs leading-4 text-stone-600">{t('orders:student.estimateDisclaimer')}</p>}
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
              className={`inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg border text-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 ${rating === value ? 'border-emerald-700 bg-emerald-100 shadow-sm' : 'border-stone-300 bg-white hover:bg-stone-100'}`}
            >
              {['😞', '🙁', '😐', '🙂', '😍'][value - 1]}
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

function getOrderCardStatus(order, t) {
  if (order.status === 'PENDING_PAYMENT') {
    return t(order.payment_status === 'FAILED' ? 'orders:paymentStatus.FAILED' : 'orders:student.paymentIncomplete');
  }
  const progress = getStudentOrderProgress(order);
  return progress ? t(`orders:student.stages.${progress === 'queue' ? 'confirmed' : progress}`) : t(`orders:status.${order.status}`);
}

function getOrderCardStatusTone(order) {
  if (order.payment_status === 'FAILED') return 'bg-red-100 text-red-900';
  if (order.status === 'READY_FOR_PICKUP') return 'bg-emerald-100 text-emerald-900';
  if (order.status === 'PREPARING' || order.status === 'PENDING_PAYMENT') return 'bg-amber-100 text-amber-900';
  if (['CANCELLED', 'REJECTED'].includes(order.status)) return 'bg-red-100 text-red-900';
  if (order.status === 'COMPLETED') return 'bg-stone-100 text-stone-700';
  return 'bg-emerald-50 text-emerald-900';
}

export function StudentOrdersPage() {
  const { t, i18n } = useTranslation(['student', 'orders', 'qr', 'common', 'feedback']);
  const { profile } = useAuth();
  const navigate = useNavigate();
  const { removePurchasedItems, addItems, shopId: cartShopId, items: cartItems } = useCart();
  const [searchParams, setSearchParams] = useSearchParams();
  const returnedOrderId = getSmritiOrderIdFromReturn(searchParams);
  const [orders, setOrders] = useState([]);
  const [activeOrderTab, setActiveOrderTab] = useState('active');
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [paymentState, setPaymentState] = useState(() => (returnedOrderId ? 'checking' : 'idle'));
  const [paymentConfirmedOrderId, setPaymentConfirmedOrderId] = useState('');
  const [showPaymentSuccess, setShowPaymentSuccess] = useState(false);
  const [notice, setNotice] = useState('');
  const [orderError, setOrderError] = useState('');
  const [paymentCheckNotice, setPaymentCheckNotice] = useState('');
  const [qrState, setQrState] = useState({});
  const [queueEstimates, setQueueEstimates] = useState({});
  const [queueError, setQueueError] = useState(false);
  const [retryingPaymentId, setRetryingPaymentId] = useState('');
  const [paymentActions, setPaymentActions] = useState({});
  const [reorderingOrderId, setReorderingOrderId] = useState('');
  const [reorderMessage, setReorderMessage] = useState('');
  const [reorderMessageOrderId, setReorderMessageOrderId] = useState('');
  const paymentOrderIdRef = useRef(returnedOrderId || readPendingPaymentOrderId());
  const verifiedReturnProcessedRef = useRef('');
  const paymentVerifyInFlightRef = useRef(new Set());
  const paymentRetryInFlightRef = useRef(new Set());

  useEffect(() => {
    if (!showPaymentSuccess) return undefined;
    const timer = window.setTimeout(() => setShowPaymentSuccess(false), 5000);
    return () => window.clearTimeout(timer);
  }, [showPaymentSuccess, paymentConfirmedOrderId]);

  const finalizeVerifiedPayment = useCallback((orderId) => {
    const snapshot = readPaymentCartSnapshot(orderId);
    if (snapshot.studentId === profile?.id && snapshot.items.length > 0) {
      removePurchasedItems(snapshot.items);
    }
    clearPaymentCartSnapshot(orderId);
    clearPendingPaymentOrderId(orderId);
  }, [profile?.id, removePurchasedItems]);

  const loadOrders = useCallback(async ({ showLoading = false } = {}) => {
    if (!profile?.id) return { ok: false, orders: [] };
    if (showLoading) setLoading(true);
    setOrderError('');
    const controller = new window.AbortController();
    const timer = window.setTimeout(() => controller.abort(), 15000);
    try {
      const { data, error } = await fetchStudentOrders(profile.id, { signal: controller.signal });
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
        setShowPaymentSuccess(true);
        paymentOrderIdRef.current = '';
        finalizeVerifiedPayment(verifiedOrder.id);
      } else if (verifiedOrder?.status === 'CANCELLED' && ['UNPAID', 'FAILED'].includes(verifiedOrder.payment_status)) {
        paymentOrderIdRef.current = '';
        clearPendingPaymentOrderId(verifiedOrder.id);
        clearPaymentCartSnapshot(verifiedOrder.id);
        setPaymentState('idle');
        setPaymentCheckNotice('');
      }
      return { ok: true, orders: nextOrders };
    } catch {
      setOrderError(t('orders:student.loadError'));
      setLoading(false);
      return { ok: false, orders: null };
    } finally {
      window.clearTimeout(timer);
    }
  }, [finalizeVerifiedPayment, profile?.id, t]);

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

  const verifyAndLoadPaymentOrder = useCallback(async (orderId, { retryPending = false } = {}) => {
    if (!orderId || paymentVerifyInFlightRef.current.size > 0) return;
    paymentVerifyInFlightRef.current.add(orderId);
    paymentOrderIdRef.current = orderId;
    savePendingPaymentOrderId(orderId);
    setVerifying(true);
    setOrderError('');
    setPaymentCheckNotice('');
    setPaymentState('checking');

    try {
      let data = null;
      const attemptLimit = retryPending ? PAYMENT_VERIFY_RETRY_DELAYS_MS.length : 0;
      for (let attempt = 0; attempt <= attemptLimit; attempt += 1) {
        const result = await verifyOrderPayment(orderId);
        if (result.error) throw result.error;
        data = result.data;
        if (!data?.payment_status) throw new Error('Payment status response is incomplete');
        setPaymentActions((previous) => ({
          ...previous,
          [orderId]: {
            continueAvailable: data?.continue_available ?? data?.retry_available ?? null,
            cancelAvailable: data?.cancel_available ?? null
          }
        }));
        const isFinal = ['PAID', 'FAILED', 'REFUND_ELIGIBLE', 'REFUND_PENDING', 'REFUNDED'].includes(data?.payment_status);
        if (isFinal || data?.payment_status === 'UNPAID' || attempt === attemptLimit) break;
        await waitForPaymentRetry(PAYMENT_VERIFY_RETRY_DELAYS_MS[attempt]);
      }

      if (data?.payment_status === 'PAID') {
        setPaymentState('retrieving');
        const result = await loadOrders({ showLoading: true });
        const matchingPaidOrder = result.orders?.some(
          (order) => order.id === orderId && order.payment_status === 'PAID'
        );
        if (result.ok && matchingPaidOrder) {
          setPaymentState('paid');
          setPaymentConfirmedOrderId(orderId);
          setShowPaymentSuccess(true);
          paymentOrderIdRef.current = '';
          finalizeVerifiedPayment(orderId);
        } else {
          setPaymentState('paid');
          setPaymentConfirmedOrderId(orderId);
          setShowPaymentSuccess(true);
          setPaymentCheckNotice(t('orders:student.paidDetailsPending'));
        }
      } else if (data?.checkout_finalized || (data?.order_status === 'CANCELLED' && ['UNPAID', 'FAILED'].includes(data.payment_status))) {
        setPaymentState('expired');
        await loadOrders({ showLoading: true });
        setActiveOrderTab('history');
        setPaymentCheckNotice(t('orders:student.paymentExpired'));
      } else if (data?.checkout_state === 'PROCESSING' || data?.checkout_state === 'UNAVAILABLE') {
        setPaymentState(data.checkout_state === 'PROCESSING' ? 'processing' : 'unconfirmed');
        await loadOrders({ showLoading: true });
        setPaymentCheckNotice(t(data.checkout_state === 'PROCESSING'
          ? 'orders:student.paymentProcessing'
          : 'orders:student.paymentCheckFailed'));
      } else if (data?.payment_status === 'FAILED') {
        setPaymentState('failed');
        await loadOrders({ showLoading: true });
        setPaymentCheckNotice(t('orders:student.paymentStatusChecked', { status: t('orders:paymentStatus.FAILED') }));
      } else if (data?.payment_status === 'UNPAID') {
        // An authoritative unpaid result is a settled UI state, not an ongoing
        // verification warning. Keep the per-order status action available.
        setPaymentState('unpaid');
        await loadOrders({ showLoading: true });
        setPaymentCheckNotice(t('orders:student.paymentUnpaidConfirmed'));
      } else if (data?.payment_status === 'PENDING') {
        setPaymentState('processing');
        await loadOrders({ showLoading: true });
        setPaymentCheckNotice(t('orders:student.paymentProcessing'));
      } else {
        setPaymentState('unconfirmed');
        await loadOrders({ showLoading: true });
        const status = t(`orders:paymentStatus.${data.payment_status}`, { defaultValue: t('orders:paymentStatus.PENDING') });
        setPaymentCheckNotice(t('orders:student.paymentStatusChecked', { status }));
      }
      // Queue estimates are optional; a stalled workload request must never
      // leave the payment status button in its checking state.
      void refreshQueueEstimates();
    } catch (error) {
      console.error('[orders] Payment/order recovery failed', {
        code: String(error?.code || 'UNKNOWN').slice(0, 80),
        status: Number.isFinite(Number(error?.status ?? error?.statusCode))
          ? Number(error?.status ?? error?.statusCode)
          : null
      });
      // A failed verification call is not evidence that payment failed. Keep the
      // order reference so the student can safely retry without paying again.
      setPaymentState('unconfirmed');
      await loadOrders({ showLoading: true });
      setOrderError(t(error?.code === 'PAYMENT_CHECK_TIMEOUT'
        ? 'orders:student.paymentCheckTimedOut'
        : 'orders:student.paymentCheckFailed'));
    } finally {
      paymentVerifyInFlightRef.current.delete(orderId);
      setVerifying(false);
    }
  }, [finalizeVerifiedPayment, loadOrders, refreshQueueEstimates, t]);

  useEffect(() => {
    if (returnedOrderId) {
      paymentOrderIdRef.current = returnedOrderId;
      savePendingPaymentOrderId(returnedOrderId);
    }
    const paymentOrderId = returnedOrderId || paymentOrderIdRef.current || readPendingPaymentOrderId();
    if (paymentOrderId) {
      if (returnedOrderId && verifiedReturnProcessedRef.current !== paymentOrderId) {
        verifiedReturnProcessedRef.current = paymentOrderId;
        void verifyAndLoadPaymentOrder(paymentOrderId, { retryPending: true });
      }
      if (returnedOrderId) setSearchParams({}, { replace: true });
      else void loadOrders({ showLoading: true });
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
    const order = orders.find((entry) => entry.id === orderId);
    const isPending = order?.status === 'PENDING_PAYMENT';
    if (!window.confirm(t(isPending ? 'orders:student.confirmCancelUnpaid' : 'orders:student.confirmCancel'))) return;
    setOrderError('');
    if (isPending) {
      if (paymentRetryInFlightRef.current.has(orderId)) return;
      paymentRetryInFlightRef.current.add(orderId);
      setRetryingPaymentId(orderId);
      try {
        const result = await cancelPendingCheckout(orderId);
        if (result.error) {
          setOrderError(t('orders:student.cancelPaymentUnavailable'));
          return;
        }
        if (result.data?.payment_status === 'PAID' || result.data?.existing_order) {
          await verifyAndLoadPaymentOrder(orderId);
          return;
        }
        if (!result.data?.cancelled) {
          setOrderError(t('orders:student.cancelPaymentUnavailable'));
          return;
        }
        clearPendingPaymentOrderId(orderId);
        clearPaymentCartSnapshot(orderId);
        if (paymentOrderIdRef.current === orderId) paymentOrderIdRef.current = '';
        setPaymentState('idle');
        setPaymentCheckNotice('');
        setPaymentActions((previous) => ({ ...previous, [orderId]: { continueAvailable: false, cancelAvailable: false } }));
        setNotice(t('orders:student.cancelledUnpaid'));
        await loadOrders();
      } catch {
        setOrderError(t('orders:student.cancelPaymentUnavailable'));
      } finally {
        paymentRetryInFlightRef.current.delete(orderId);
        setRetryingPaymentId('');
      }
      return;
    }
    const result = await cancelStudentOrder(orderId);
    if (result?.error) {
      setOrderError(t('orders:student.cancelPaymentUnavailable'));
      return;
    }
    await loadOrders();
  }

  async function handleRetryOrders() {
    const paymentOrderId = paymentOrderIdRef.current || readPendingPaymentOrderId();
    if (paymentOrderId && paymentState !== 'paid') {
      verifiedReturnProcessedRef.current = '';
      await verifyAndLoadPaymentOrder(paymentOrderId);
      return;
    }
    await loadOrders({ showLoading: true });
    await refreshQueueEstimates();
  }

  async function handleContinuePayment(orderId) {
    if (!orderId || paymentRetryInFlightRef.current.has(orderId)) return;
    paymentRetryInFlightRef.current.add(orderId);
    setRetryingPaymentId(orderId);
    setNotice('');
    setOrderError('');
    paymentOrderIdRef.current = orderId;
    savePendingPaymentOrderId(orderId);
    try {
      const result = await continueCheckoutPayment(orderId);
      if (result.error) {
        const refreshed = await loadOrders({ showLoading: true });
        const current = refreshed.orders?.find((order) => order.id === orderId);
        if (current?.payment_status === 'PAID') return;
        if (current?.status === 'CANCELLED' && ['UNPAID', 'INITIATED', 'FAILED'].includes(current.payment_status)) {
          setPaymentState('expired');
          setPaymentCheckNotice('');
          setActiveOrderTab('history');
          setNotice(t('orders:student.paymentExpired'));
          return;
        }
        setOrderError(t('orders:student.paymentContinueFailed'));
        return;
      }
      verifiedReturnProcessedRef.current = '';
      await verifyAndLoadPaymentOrder(orderId);
    } catch {
      setOrderError(t('orders:student.paymentContinueFailed'));
    } finally {
      paymentRetryInFlightRef.current.delete(orderId);
      setRetryingPaymentId('');
    }
  }

  async function handleSubmitRating(orderId, rating, feedback) {
    const { error } = await submitOrderRating({ orderId, rating, feedback });
    if (error) return false;
    setNotice(t('feedback:thanks'));
    await loadOrders();
    return true;
  }

  async function handleRepeatOrder(order) {
    if (reorderingOrderId) return;
    setReorderingOrderId(order.id);
    setReorderMessageOrderId(order.id);
    setReorderMessage('');
    try {
      const currentMenu = await fetchStudentMenu();
      if (currentMenu.error) throw currentMenu.error;
      const liveItems = new Map((currentMenu.items || []).map((item) => [item.id, item]));
      const selections = [];
      const unavailable = [];
      for (const pastItem of order.order_items || []) {
        const item = liveItems.get(pastItem.food_item_id);
        const stock = getAvailableStock(item);
        if (!item || stock <= 0) {
          unavailable.push(getLocalizedText(pastItem, 'name_snapshot_en', 'name_snapshot_hi', i18n.language));
          continue;
        }
        const alreadyInCart = cartShopId === item.shop_id
          ? cartItems.find((entry) => entry.id === item.id)?.quantity || 0
          : 0;
        const quantity = Math.min(Number(pastItem.quantity || 0), Math.max(0, stock - alreadyInCart));
        if (quantity <= 0) {
          unavailable.push(getLocalizedText(pastItem, 'name_snapshot_en', 'name_snapshot_hi', i18n.language));
          continue;
        }
        selections.push({ item, quantity, maxQuantity: stock });
      }

      if (selections.length === 0) {
        setReorderMessage(t('orders:student.repeatUnavailable'));
        return;
      }
      const added = addItems(selections, () => window.confirm(t('orders:cart.differentShopConfirm')));
      if (!added) return;
      if (order.status === 'CANCELLED') {
        navigate('/cart');
        return;
      }
      setReorderMessage(unavailable.length
        ? t('orders:student.repeatSomeUnavailable', { items: unavailable.join(', ') })
        : t('orders:student.repeatAdded'));
    } catch {
      setReorderMessage(t('orders:student.repeatFailed'));
    } finally {
      setReorderingOrderId('');
    }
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
  const pickupOrderId = searchParams.get('pickup_order_id');
  const pickupOrderTab = orderGroups.active.some((order) => order.id === pickupOrderId) ? 'active'
    : orderGroups.history.some((order) => order.id === pickupOrderId) ? 'history' : null;

  useEffect(() => {
    if (!pickupOrderTab) return;
    setActiveOrderTab(pickupOrderTab);
    const frame = window.requestAnimationFrame(() => {
      const orderCard = document.getElementById(`pickup-order-${pickupOrderId}`);
      orderCard?.focus({ preventScroll: true });
      orderCard?.scrollIntoView({ block: 'start' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pickupOrderId, pickupOrderTab]);

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <h1 className="text-2xl font-bold tracking-tight text-stone-950">{t('student:orders.title')}</h1>

      {showPaymentSuccess && paymentState === 'paid' && (
        <div role="status" className="fixed right-4 top-20 z-40 max-w-[calc(100vw-2rem)] rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900 shadow-md">
          {confirmedOrderToken
            ? t('orders:student.paymentVerifiedWithToken', { token: confirmedOrderToken })
            : t('orders:student.paymentVerifiedNotice')}
        </div>
      )}

      {paymentState === 'failed' && orders.length > 0 && !orders.some((order) => order.id === paymentOrderIdRef.current) && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-950">
          <p className="font-semibold">{t('orders:student.paymentUnsuccessful')}</p>
          <button type="button" disabled={verifying} onClick={handleRetryOrders} className="mt-2 min-h-11 rounded-lg border border-red-300 px-4 py-2 font-semibold hover:bg-red-100 disabled:opacity-60">{t('orders:student.verifyPaymentBtn')}</button>
        </div>
      )}

      {isPaymentRecovery && orders.length > 0 && !orders.some((order) => order.id === paymentOrderIdRef.current) && (
        <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <p>{t(paymentState === 'retrieving' ? 'orders:student.paymentRetrieving' : 'orders:student.paymentChecking')}</p>
        </div>
      )}

      {paymentState === 'unconfirmed' && orders.length > 0 && !orders.some((order) => order.id === paymentOrderIdRef.current) && (
        <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <p>{t('orders:student.paymentNotConfirmed')}</p>
          <button type="button" disabled={verifying} onClick={handleRetryOrders} className="mt-2 min-h-11 rounded-lg border border-amber-400 bg-white px-4 py-2 font-semibold text-amber-950 hover:bg-amber-100 disabled:opacity-60">
            {verifying ? t('orders:student.checkingAgain') : t('orders:student.verifyPaymentBtn')}
          </button>
        </div>
      )}

      {paymentCheckNotice && !['failed', 'unconfirmed'].includes(paymentState) && orders.length > 0 && !orders.some((order) => order.id === paymentOrderIdRef.current) && <p role="status" className="rounded-lg border border-stone-200 bg-white px-4 py-2 text-sm font-medium text-stone-800">{paymentCheckNotice}</p>}

      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          {notice}
        </div>
      )}

      {orderError && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          {orderError} <button type="button" onClick={handleRetryOrders} className="ml-2 min-h-11 font-semibold underline">{t('orders:student.retryOrder')}</button>
        </div>
      )}

      {orderListState === 'loading' ? (
        <LoadingState label={t('common:loading')} />
      ) : orderListState === 'recovering' ? (
        <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950">
          <p>{paymentCheckNotice || t('orders:student.orderDetailsUnavailable')}</p>
          <button type="button" disabled={verifying} onClick={handleRetryOrders} className="min-h-11 rounded-lg border border-amber-600 px-4 py-2 font-semibold hover:bg-amber-100 disabled:opacity-60">{verifying ? t('orders:student.checkingAgain') : t('orders:student.verifyPaymentBtn')}</button>
        </div>
      ) : orderListState === 'empty' ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          {t('student:orders.empty')}
        </div>
      ) : orderListState === 'orders' ? (
        <div className="space-y-4">
          <div role="tablist" aria-label={t('orders:student.orderTabs')} className="inline-flex max-w-full rounded-xl bg-stone-100 p-1">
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
                  className={`min-h-11 rounded-lg px-3 text-sm font-semibold transition-colors sm:px-4 ${selected ? 'bg-white text-stone-950 shadow-xs' : 'text-stone-600 hover:text-stone-950'}`}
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
              <article key={order.id} id={`pickup-order-${order.id}`} tabIndex={-1} className={`scroll-mt-20 space-y-3 rounded-2xl border border-stone-200 bg-white p-4 shadow-xs transition-shadow hover:shadow-sm focus:outline-none focus:ring-2 focus:ring-emerald-700 ${activeOrderTab === 'history' ? '' : 'sm:p-5'}`}>
                <header className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    {order.payment_status === 'PAID' && formatOrderToken(order) ? <>
                      <p className="text-xs font-semibold text-stone-600">{t('orders:student.orderToken')}</p>
                      <p className={`mt-0.5 font-extrabold tabular-nums tracking-tight text-emerald-900 ${activeOrderTab === 'history' ? 'text-2xl leading-8' : 'text-4xl leading-10'}`}>{formatOrderToken(order)}</p>
                    </> : order.status === 'PENDING_PAYMENT' && <p className="text-base font-bold text-amber-900">{t('orders:student.paymentIncomplete')}</p>}
                    <p className="mt-1 break-words text-sm font-semibold text-stone-900">{getLocalizedText(order.shops, 'name_en', 'name_hi', i18n.language)}</p>
                    <p className="text-xs leading-5 text-stone-600">{formatDateTimeIST(order.placed_at, i18n.language)}</p>
                  </div>

                  <div className="flex max-w-full flex-wrap items-center gap-1.5">
                    <span className={`max-w-full rounded-full px-3 py-1 text-xs font-bold ${getOrderCardStatusTone(order)}`}>{getOrderCardStatus(order, t)}</span>
                    {['REFUND_ELIGIBLE', 'REFUND_PENDING', 'REFUNDED'].includes(order.payment_status) && <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900">{t(`orders:paymentStatus.${order.payment_status}`)}</span>}
                  </div>
                </header>

                {activeOrderTab === 'active' && <StudentOrderProgress
                  order={order}
                  aheadCount={queueEstimates[order.id]}
                  queueError={queueError}
                  t={t}
                  language={i18n.language}
                />}

                <ul className="divide-y divide-stone-100 text-sm">
                  {(order.order_items || []).map((item) => (
                    <li key={item.id} className="flex min-w-0 items-center justify-between gap-3 py-1.5">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <div className="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-stone-100">
                          {(item.image_url || getDemoMenuImage(item.name_snapshot_en)) && <img src={item.image_url || getDemoMenuImage(item.name_snapshot_en)} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />}
                        </div>
                        <span className="min-w-0 break-words text-sm font-medium leading-5 text-stone-800">{getLocalizedText(item, 'name_snapshot_en', 'name_snapshot_hi', i18n.language)} <span className="text-stone-600">× {formatNumber(item.quantity, i18n.language)}</span></span>
                      </div>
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

                {paymentCheckNotice && order.id === paymentOrderIdRef.current && <p role="status" className="rounded-lg border border-stone-200 bg-stone-50 px-3 py-2 text-sm text-stone-800">{paymentCheckNotice}</p>}

                {order.status === 'COMPLETED' && order.payment_status === 'PAID' && (
                  <div className="space-y-2">
                    <button type="button" disabled={Boolean(reorderingOrderId)} onClick={() => handleRepeatOrder(order)} className="min-h-11 rounded-lg border border-emerald-800 px-4 py-2 text-sm font-bold text-emerald-900 transition-colors hover:bg-emerald-50 disabled:opacity-60">
                      {reorderingOrderId === order.id ? t('orders:student.repeatingOrder') : t('orders:student.repeatOrder')}
                    </button>
                    {reorderMessage && reorderMessageOrderId === order.id && <p role="status" className="text-sm leading-5 text-stone-700">{reorderMessage}</p>}
                  </div>
                )}

                {['queue', 'preparing', 'ready'].includes(getStudentOrderProgress(order)) && (
                  <div>
                    <button
                      type="button"
                      aria-expanded={Boolean(qrState[order.id]?.open)}
                      onClick={() => handleToggleQr(order.id)}
                      className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-emerald-800 px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-emerald-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2"
                    >
                      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5" stroke="currentColor" strokeWidth="1.8"><path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h-3zM20 14v3M14 20h3M20 20h1" /></svg>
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

                {(order.status === 'PENDING_PAYMENT' || (order.status === 'CANCELLED' && ['UNPAID', 'INITIATED', 'FAILED'].includes(order.payment_status))) && <div className="flex flex-wrap gap-2 pt-1">
                  {order.status === 'PENDING_PAYMENT' && ['UNPAID', 'INITIATED', 'FAILED'].includes(order.payment_status) && paymentActions[order.id]?.continueAvailable !== false && (
                    <button
                      type="button"
                      disabled={verifying || Boolean(retryingPaymentId)}
                      onClick={() => handleContinuePayment(order.id)}
                      className="min-h-11 rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-900 disabled:cursor-wait disabled:opacity-60"
                    >
                      {retryingPaymentId === order.id ? t('orders:student.retryingPayment') : t(order.payment_status === 'FAILED' ? 'orders:student.retryPayment' : 'orders:student.continuePayment')}
                    </button>
                  )}
                  {order.status === 'PENDING_PAYMENT' && (
                    <button
                      type="button"
                      disabled={verifying || Boolean(retryingPaymentId)}
                      onClick={() => verifyAndLoadPaymentOrder(order.id)}
                      className="min-h-11 rounded-lg border border-emerald-800 px-4 py-2 text-sm font-semibold text-emerald-900 hover:bg-emerald-50 disabled:cursor-wait disabled:opacity-60"
                    >
                      {verifying ? t('orders:student.checkingAgain') : t('orders:student.verifyPaymentBtn')}
                    </button>
                  )}
                  {order.status === 'CANCELLED' && ['UNPAID', 'INITIATED', 'FAILED'].includes(order.payment_status) && (
                    <button type="button" disabled={Boolean(reorderingOrderId)} onClick={() => handleRepeatOrder(order)} className="min-h-11 rounded-lg border border-emerald-800 px-4 py-2 text-sm font-semibold text-emerald-900 transition-colors hover:bg-emerald-50 disabled:opacity-60">{reorderingOrderId === order.id ? t('orders:student.repeatingOrder') : t('orders:student.orderAgain')}</button>
                  )}
                </div>}
                <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 border-t border-stone-100 pt-2">
                  <details className="group min-w-0 flex-1 text-sm text-stone-600">
                    <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-1 font-medium transition-colors hover:text-emerald-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 [&::-webkit-details-marker]:hidden">
                      {t('orders:student.viewOrderDetails')}
                      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-4 w-4 transition-transform group-open:rotate-180" stroke="currentColor" strokeWidth="1.8"><path d="m6 9 6 6 6-6" /></svg>
                    </summary>
                    <p className="pb-2 break-all text-xs leading-5">{t('orders:student.orderReference')}: {order.id}</p>
                    <p className="pb-2 text-xs leading-5">{t(`orders:paymentStatus.${order.payment_status}`)}</p>
                  </details>
                  {(order.status === 'NEW' || (order.status === 'PENDING_PAYMENT' && paymentActions[order.id]?.cancelAvailable !== false)) && (
                    <button
                      type="button"
                      disabled={verifying || Boolean(retryingPaymentId)}
                      onClick={() => handleCancel(order.id)}
                      className="min-h-11 rounded-lg px-2 text-sm font-semibold text-red-800 transition-colors hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-700 disabled:opacity-60"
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

function StudentExpenseSummary({ studentId }) {
  const { t, i18n } = useTranslation(['student', 'common']);
  const [state, setState] = useState({ loading: true, error: false, orders: [] });
  useEffect(() => {
    if (!studentId) return undefined;
    let active = true;
    fetchStudentOrders(studentId).then((result) => {
      if (!active) return;
      setState({ loading: false, error: Boolean(result.error), orders: result.data || [] });
    }).catch(() => {
      if (active) setState({ loading: false, error: true, orders: [] });
    });
    return () => { active = false; };
  }, [studentId]);
  const monthKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).format(new Date());
  const monthOrders = state.orders.filter((order) => order.placed_at
    && new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).format(new Date(order.placed_at)) === monthKey);
  const paidOrders = monthOrders.filter((order) => ['PAID', 'REFUND_PENDING', 'REFUND_ELIGIBLE', 'REFUNDED'].includes(order.payment_status));
  const grossPaidPaise = paidOrders.reduce((sum, order) => sum + Number(order.total_paise || 0), 0);
  const refundDetailsUnavailable = paidOrders.length > 0 && paidOrders.some((order) => order.refund_amount_paise == null || !Number.isFinite(Number(order.refund_amount_paise)));

  return <section className="rounded-xl border border-stone-200 bg-white p-4 shadow-xs" aria-labelledby="student-expense-heading">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 id="student-expense-heading" className="font-semibold text-stone-950">{t('profile.expensesTitle')}</h2>
        <p className="mt-1 text-sm text-stone-600">{t('profile.monthlyFoodSpend')}</p>
        <p className="mt-1 text-xl font-bold tabular-nums text-emerald-900">{state.loading ? t('common:loading') : state.error ? '—' : formatCurrencyPaise(grossPaidPaise, i18n.language)}</p>
        {!state.loading && (state.error ? <p role="status" className="text-xs text-stone-600">{t('profile.expensesUnavailable')}</p>
          : refundDetailsUnavailable ? <p className="text-xs leading-5 text-amber-800">{t('profile.grossBeforeRefunds')}</p>
            : <p className="text-xs text-stone-600">{t('profile.verifiedPaymentTotal')}</p>)}
      </div>
      <Link to="/student/orders" className="inline-flex min-h-11 items-center rounded-lg border border-stone-300 px-3 text-sm font-semibold text-stone-800 hover:bg-stone-50">{t('profile.viewSpending')}</Link>
    </div>
  </section>;
}

function StudentFavoritesPanel({ studentId }) {
  const { t, i18n } = useTranslation(['student', 'orders', 'common', 'menu']);
  const { addItem } = useCart();
  const [state, setState] = useState({ loading: true, error: false, ids: [], items: [] });
  useEffect(() => {
    if (!studentId) return undefined;
    let active = true;
    Promise.all([fetchStudentFavorites(studentId), fetchPublicMenu()]).then(([favorites, menu]) => {
      if (!active) return;
      setState({
        loading: false,
        error: Boolean(favorites.error || menu.error),
        ids: (favorites.data || []).map((row) => row.food_item_id),
        items: menu.items || []
      });
    }).catch(() => { if (active) setState((current) => ({ ...current, loading: false, error: true })); });
    return () => { active = false; };
  }, [studentId]);

  async function remove(itemId) {
    const { error } = await removeStudentFavorite(studentId, itemId);
    if (!error) setState((current) => ({ ...current, ids: current.ids.filter((id) => id !== itemId) }));
  }

  const favorites = state.ids.map((id) => ({ id, item: state.items.find((entry) => entry.id === id) || null }));
  return <section className="rounded-xl border border-stone-200 bg-white p-4" aria-labelledby="student-favorites-heading">
    <h2 id="student-favorites-heading" className="font-semibold text-stone-950">{t('student:favorites.title')}</h2>
    {state.loading ? <p className="mt-2 text-sm text-stone-600">{t('common:loading')}</p>
      : state.error ? <p role="status" className="mt-2 text-sm text-stone-600">{t('student:favorites.loadError')}</p>
        : favorites.length === 0 ? <p className="mt-2 text-sm text-stone-600">{t('student:favorites.empty')}</p>
          : <ul className="mt-3 divide-y divide-stone-100">
            {favorites.map(({ id, item }) => <li key={id} className="flex min-w-0 items-center gap-3 py-3 first:pt-0 last:pb-0">
              {item?.image_url && <img src={item.image_url} alt="" loading="lazy" decoding="async" className="h-12 w-12 shrink-0 rounded-lg object-cover" />}
              <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-stone-950">{item ? getLocalizedText(item, 'name_en', 'name_hi', i18n.language) : t('student:favorites.itemUnavailable')}</p>
                <p className="text-sm font-bold text-emerald-900">{item ? formatCurrencyPaise(item.price_paise, i18n.language) : '—'}</p>
                <p className={`text-xs ${item?.is_available ? 'text-emerald-800' : 'text-stone-600'}`}>{item?.is_available ? t('menu:student.availableTag') : t('student:favorites.itemUnavailable')}</p></div>
              {item?.is_available && <button type="button" onClick={() => addItem(item, () => window.confirm(t('orders:cart.differentShopConfirm')), getAvailableStock(item))} className="min-h-10 shrink-0 rounded-lg bg-emerald-800 px-3 text-xs font-semibold text-white">{t('orders:cart.addToCart')}</button>}
              <button type="button" onClick={() => { void remove(id); }} aria-label={t('student:favorites.remove', { name: item ? getLocalizedText(item, 'name_en', 'name_hi', i18n.language) : t('student:favorites.itemUnavailable') })} className="min-h-10 min-w-10 shrink-0 rounded-lg border border-stone-300 px-2 text-lg text-stone-700">×</button>
            </li>)}
          </ul>}
  </section>;
}

function ProfileRow({ icon, title, hint, onClick, to, danger = false }) {
  const paths = {
    orders: <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M8 8h8M8 12h8M8 16h5" /></>,
    favorites: <path d="M20.8 8.8c0 5.1-8.8 11-8.8 11s-8.8-5.9-8.8-11a4.7 4.7 0 0 1 8.8-2.1 4.7 4.7 0 0 1 8.8 2.1Z" />,
    expenses: <><rect x="3" y="5" width="18" height="15" rx="2" /><path d="M3 9h18M16 14h3" /></>,
    personal: <><circle cx="12" cy="8" r="3" /><path d="M5 21a7 7 0 0 1 14 0" /></>,
    security: <><path d="M12 2 4 6v6c0 5 3.5 8 8 10 4.5-2 8-5 8-10V6l-8-4Z" /><path d="m9 12 2 2 4-4" /></>,
    language: <><path d="M3 5h11M8 3v2m4 0c-1 4-3 7-7 9m1-6c1 3 3 5 6 7M14 21l4-10 4 10m-6-4h4" /></>,
    appearance: <path d="M20 15A8 8 0 0 1 9 4 8 8 0 1 0 20 15Z" />,
    signout: <><path d="M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5M14 8l4 4-4 4M9 12h9" /></>
  };
  const content = <><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-stone-100 text-stone-800"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{paths[icon]}</svg></span><span className="min-w-0 flex-1"><span className={`block text-sm font-bold ${danger ? 'text-red-700' : 'text-stone-950'}`}>{title}</span><span className="block text-xs leading-5 text-stone-600">{hint}</span></span><span aria-hidden="true" className="text-xl text-stone-500">›</span></>;
  const className = "flex min-h-16 w-full items-center gap-3 border-t border-stone-100 px-4 py-2.5 text-left hover:bg-stone-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-700";
  return to ? <Link to={to} className={className}>{content}</Link> : <button type="button" onClick={onClick} className={className}>{content}</button>;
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
    sendReauthenticationCode,
    changeAppLanguage
  } = useAuth();
  const { preference, setThemePreference } = useTheme();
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
  const [panel, setPanel] = useState('');

  useEffect(() => { window.scrollTo({ top: 0, behavior: 'auto' }); }, [panel]);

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

  const name = profile?.full_name?.trim() || t('student:profile.studentAccount');
  const parts = name.split(/\s+/).filter(Boolean);
  const initials = (parts.length > 1 ? `${parts[0][0]}${parts.at(-1)[0]}` : name.slice(0, 2)).toLocaleUpperCase(i18n.language === 'hi' ? 'hi-IN' : 'en-IN');
  const panelTitles = { expenses: t('student:profile.expensesTitle'), favorites: t('student:favorites.title'), personal: t('student:profile.personalInfo'), security: t('student:profile.accountSecurity'), language: t('student:profile.language'), appearance: t('student:profile.appearance') };

  return (
    <div className="mx-auto max-w-2xl scroll-mt-20 space-y-4 pb-6 pt-1">
      {panel ? <div className="flex items-center gap-3"><button type="button" onClick={() => setPanel('')} className="inline-flex min-h-11 items-center rounded-lg border border-stone-300 px-3 text-sm font-semibold text-stone-800 hover:bg-stone-100">← {t('student:profile.backToProfile')}</button><h1 className="text-xl font-bold text-stone-950">{panelTitles[panel]}</h1></div> : <>
        <h1 className="text-xl font-bold text-stone-950">{t('student:profile.title')}</h1>
        <section className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-xs">
          <div className="flex items-center gap-3 px-4 py-4">
            <span aria-hidden="true" className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-lg font-bold text-emerald-900">{initials}</span>
            <div className="min-w-0 flex-1"><h2 className="truncate text-lg font-bold text-stone-950">{name}</h2><p className="text-sm text-stone-600">{t('student:profile.studentAccount')}</p><button type="button" onClick={() => { setEditing(true); setPanel('personal'); }} className="min-h-11 text-sm font-semibold text-emerald-800 hover:underline">{t('student:profile.editProfile')}</button></div>
          </div>
          <ProfileRow icon="orders" title={t('student:profile.myOrders')} hint={t('student:profile.myOrdersHint')} to="/student/orders" />
          <ProfileRow icon="expenses" title={t('student:profile.expensesTitle')} hint={t('student:profile.expensesHint')} onClick={() => setPanel('expenses')} />
          <ProfileRow icon="favorites" title={t('student:favorites.title')} hint={t('student:favorites.profileHint')} onClick={() => setPanel('favorites')} />
          <ProfileRow icon="personal" title={t('student:profile.personalInfo')} hint={t('student:profile.personalInfoRowHint')} onClick={() => setPanel('personal')} />
          <ProfileRow icon="security" title={t('student:profile.accountSecurity')} hint={t('student:profile.accountSecurityHint')} onClick={() => setPanel('security')} />
          <ProfileRow icon="language" title={t('student:profile.language')} hint={t('student:profile.languageHint')} onClick={() => setPanel('language')} />
          <ProfileRow icon="appearance" title={t('student:profile.appearance')} hint={t('student:profile.appearanceHint')} onClick={() => setPanel('appearance')} />
          <ProfileRow icon="signout" title={t('common:signOut')} hint="" onClick={handleSignOut} danger />
        </section>
      </>}

      {panel === 'expenses' && <StudentExpenseSummary studentId={profile?.id} />}
      {panel === 'favorites' && <StudentFavoritesPanel studentId={profile?.id} />}

      {profileMessage && <p role={profileMessage.ok ? 'status' : 'alert'} className={`rounded-lg border px-4 py-3 text-sm ${profileMessage.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-200 bg-red-50 text-red-900'}`}>{profileMessage.text}</p>}

      {panel === 'personal' && <section className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 sm:p-5">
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
      </section>}

      {panel === 'security' && <section className="space-y-3 rounded-xl border border-stone-200 bg-white p-4 sm:p-5">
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
      </section>}

      {panel === 'security' && <section className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 sm:p-5">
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
      </section>}

      {panel === 'language' && <section className="grid gap-2 rounded-xl border border-stone-200 bg-white p-4">
        {['en', 'hi'].map((language) => <button key={language} type="button" onClick={() => changeAppLanguage(language)} aria-pressed={i18n.language === language} className={`min-h-12 rounded-lg border px-4 text-left text-sm font-semibold ${i18n.language === language ? 'border-emerald-700 bg-emerald-50 text-emerald-900' : 'border-stone-300 text-stone-800 hover:bg-stone-50'}`}>{language === 'en' ? 'English' : 'हिन्दी'}</button>)}
      </section>}
      {panel === 'appearance' && <section className="grid gap-2 rounded-xl border border-stone-200 bg-white p-4">
        {['system', 'light', 'dark'].map((theme) => <button key={theme} type="button" onClick={() => setThemePreference(theme)} aria-pressed={preference === theme} className={`min-h-12 rounded-lg border px-4 text-left text-sm font-semibold ${preference === theme ? 'border-emerald-700 bg-emerald-50 text-emerald-900' : 'border-stone-300 text-stone-800 hover:bg-stone-50'}`}>{t(`common:appearance.${theme}`)}</button>)}
      </section>}
    </div>
  );
}
