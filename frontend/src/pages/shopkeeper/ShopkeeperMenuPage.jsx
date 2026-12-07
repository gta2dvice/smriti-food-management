import { useCallback, useEffect, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { getLocalizedText } from '../../i18n/localizedContent.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { ROLES } from '../../lib/roles.js';
import { formatCurrencyPaise, formatNumber } from '../../i18n/formatters.js';
import {
  paiseToRupeesInput,
  validateCategoryInput,
  validateFoodImageFile,
  validateFoodItemInput
} from '../../lib/menuValidation.js';
import {
  archiveFoodItem,
  archiveShopCategory,
  fetchShopCategories,
  fetchShopMenuItems,
  saveFoodItemWithOptionalImage,
  saveShopCategory,
  subscribeToMenuUpdates,
  toggleItemAvailability,
  updateItemStock
} from '../../services/menuService.js';

function resolveMenuError(err, t) {
  const code = err?.code || '';
  const msg = (err?.message || '').toLowerCase();

  if (code && t(`errors:${code}`, { defaultValue: '' })) {
    return t(`errors:${code}`);
  }
  if (code === '23505' || msg.includes('duplicate')) {
    if (msg.includes('category') || msg.includes('food_categories')) {
      return t('errors:DUPLICATE_CATEGORY');
    }
    return t('errors:DUPLICATE_ITEM');
  }
  if (msg.includes('tracked stock is zero')) {
    return t('errors:STOCK_ZERO_UNAVAILABLE');
  }
  if (msg.includes('active reservations')) {
    return t('errors:STOCK_BELOW_RESERVED');
  }
  return t('errors:MENU_SAVE_FAILED');
}

export default function ShopkeeperMenuPage() {
  const { t, i18n } = useTranslation(['menu', 'errors', 'common']);
  const { profile } = useAuth();
  const { activeAssignment } = useOutletContext();
  const shopId = activeAssignment?.shop_id;
  const canEdit = profile?.role === ROLES.SHOPKEEPER;

  const [tab, setTab] = useState('availability');
  const [categories, setCategories] = useState([]);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState(null);

  const loadMenu = useCallback(async () => {
    if (!shopId) {
      setLoading(false);
      return;
    }
    const [catsRes, itemsRes] = await Promise.all([
      fetchShopCategories(shopId),
      fetchShopMenuItems(shopId)
    ]);
    setCategories(catsRes.data || []);
    setItems(itemsRes.data || []);
    setLoading(false);
  }, [shopId]);

  useEffect(() => {
    loadMenu();
    if (!shopId) return undefined;
    return subscribeToMenuUpdates(`shop-menu-${shopId}`, shopId, loadMenu);
  }, [loadMenu, shopId]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-xl font-bold text-slate-900">{t('menu:title')}</h2>
        <div className="flex flex-wrap gap-2">
          {['availability', 'items', 'categories'].map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setTab(key);
                setFeedback(null);
              }}
              className={`min-h-11 rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
                tab === key
                  ? 'bg-blue-700 text-white'
                  : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              {t(`menu:tabs.${key}`)}
            </button>
          ))}
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm font-medium ${
            feedback.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          {t('common:loading')}
        </div>
      ) : tab === 'availability' ? (
        <QuickAvailabilityTab
          items={items}
          categories={categories}
          canEdit={canEdit}
          lang={i18n.language}
          t={t}
          onFeedback={setFeedback}
          onReload={loadMenu}
        />
      ) : tab === 'items' ? (
        <MenuItemsTab
          shopId={shopId}
          categories={categories}
          items={items}
          canEdit={canEdit}
          lang={i18n.language}
          t={t}
          onFeedback={setFeedback}
          onReload={loadMenu}
        />
      ) : (
        <CategoriesTab
          shopId={shopId}
          categories={categories}
          canEdit={canEdit}
          lang={i18n.language}
          t={t}
          onFeedback={setFeedback}
          onReload={loadMenu}
        />
      )}
    </div>
  );
}

function QuickAvailabilityTab({ items, categories, canEdit, lang, t, onFeedback, onReload }) {
  const [busyId, setBusyId] = useState(null);
  const [stockDrafts, setStockDrafts] = useState({});
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');

  async function handleToggle(item) {
    if (!canEdit) return;
    if (item.is_available && !window.confirm(t('menu:items.confirmMakeUnavailable'))) {
      return;
    }
    setBusyId(item.id);
    onFeedback(null);
    const { error } = await toggleItemAvailability(item.id, !item.is_available);
    setBusyId(null);

    if (error) {
      onFeedback({ ok: false, text: resolveMenuError(error, t) });
      return;
    }
    await onReload();
  }

  async function handleSaveStock(item) {
    if (!canEdit) return;
    const raw = stockDrafts[item.id] ?? item.inventory?.stock_quantity ?? 0;
    const qty = Number(raw);
    if (!Number.isInteger(qty) || qty < 0) {
      onFeedback({ ok: false, text: t('errors:INVALID_STOCK') });
      return;
    }
    setBusyId(item.id);
    onFeedback(null);
    const { error } = await updateItemStock(item.id, item.track_inventory, qty);
    setBusyId(null);

    if (error) {
      onFeedback({ ok: false, text: resolveMenuError(error, t) });
      return;
    }
    onFeedback({ ok: true, text: t('common:saved') });
    await onReload();
  }

  if (items.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
        {t('menu:items.empty')}
      </div>
    );
  }

  const normalizedSearch = search.trim().toLocaleLowerCase(lang === 'hi' ? 'hi-IN' : 'en-IN');
  const filteredItems = items.filter((item) => {
    const matchesCategory = categoryFilter === 'ALL' || item.category_id === categoryFilter;
    const searchableText = `${item.name_en || ''} ${item.name_hi || ''}`.toLocaleLowerCase(lang === 'hi' ? 'hi-IN' : 'en-IN');
    return matchesCategory && (!normalizedSearch || searchableText.includes(normalizedSearch));
  });

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(12rem,0.7fr)]">
        <label className="sr-only" htmlFor="shopkeeper-menu-search">{t('menu:student.availabilitySearch')}</label>
        <input id="shopkeeper-menu-search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t('menu:student.availabilitySearch')} className="min-h-12 rounded-lg border border-stone-300 bg-white px-4 text-base text-stone-950 placeholder:text-stone-500 focus:border-emerald-800 focus:outline-none focus:ring-2 focus:ring-emerald-700/30" />
        <label className="sr-only" htmlFor="shopkeeper-menu-category">{t('menu:student.availabilityAllCategories')}</label>
        <select id="shopkeeper-menu-category" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)} className="min-h-12 rounded-lg border border-stone-300 bg-white px-3 text-base font-semibold text-stone-900 focus:border-emerald-800 focus:outline-none focus:ring-2 focus:ring-emerald-700/30">
          <option value="ALL">{t('menu:student.availabilityAllCategories')}</option>
          {categories.map((category) => <option key={category.id} value={category.id}>{getLocalizedText(category, 'name_en', 'name_hi', lang)}</option>)}
        </select>
      </div>
      <p className="text-sm font-medium text-stone-700">{t('menu:items.tapToToggle')}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {filteredItems.map((item) => {
          const stockQty = item.inventory?.stock_quantity ?? 0;
          const reservedQty = item.inventory?.reserved_quantity ?? 0;
          const availableStock = Math.max(0, stockQty - reservedQty);
          const displayName = getLocalizedText(item, 'name_en', 'name_hi', lang);

          return (
            <div
              key={item.id}
              className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="break-words text-lg font-bold text-stone-950">{displayName}</h3>
                  <p className="text-base font-bold text-stone-800">
                    {formatCurrencyPaise(item.price_paise, lang)}
                  </p>
                  <div className="mt-1 flex flex-wrap gap-1.5 text-xs">
                    {item.is_hidden && (
                      <span className="rounded-full bg-slate-200 px-2 py-0.5 font-medium text-slate-700">
                        {t('menu:status.hidden')}
                      </span>
                    )}
                    <span className={`rounded-full px-2.5 py-1 text-sm font-semibold ${item.is_available ? 'bg-emerald-100 text-emerald-950' : 'bg-stone-200 text-stone-800'}`}>
                      {item.is_available ? t('menu:status.available') : t('menu:status.unavailable')}
                    </span>
                    <span className="rounded-full bg-stone-100 px-2.5 py-1 text-sm text-stone-800">
                      {item.track_inventory
                        ? `${t('menu:status.inStock')}: ${formatNumber(availableStock, lang)}`
                        : t('menu:status.manual')}
                    </span>
                  </div>
                </div>

                {canEdit ? (
                  <button
                    type="button"
                    onClick={() => handleToggle(item)}
                    disabled={!item.is_available && item.track_inventory && availableStock <= 0 || busyId === item.id}
                    className={`min-h-14 min-w-36 shrink-0 rounded-xl px-4 py-2 text-base font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${
                      item.is_available
                        ? 'bg-stone-800 text-white hover:bg-stone-900'
                        : 'bg-emerald-800 text-white hover:bg-emerald-900'
                    }`}
                  >
                    {busyId === item.id ? t('common:saving') : item.is_available ? t('menu:items.markUnavailable') : item.track_inventory && availableStock <= 0 ? t('menu:items.cannotEnableOutOfStock') : t('menu:items.markAvailable')}
                  </button>
                ) : (
                  <span
                    className={`rounded-xl px-3 py-2 text-sm font-bold text-white ${
                      item.is_available ? 'bg-emerald-700' : 'bg-red-600'
                    }`}
                  >
                    {item.is_available ? t('menu:status.available') : t('menu:status.unavailable')}
                  </span>
                )}
              </div>

              {canEdit && item.track_inventory && (
                <div className="flex items-center gap-2 border-t border-slate-100 pt-3">
                  <label className="text-xs font-medium text-slate-600">
                    {t('menu:items.stockQuantity')}:
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={stockDrafts[item.id] ?? stockQty}
                    onChange={(e) =>
                      setStockDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                    }
                    className="w-24 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-semibold"
                  />
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => handleSaveStock(item)}
                    className="min-h-10 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                  >
                    {t('menu:items.updateStockBtn')}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {filteredItems.length === 0 && <p className="rounded-xl border border-stone-200 bg-white p-6 text-center text-base font-medium text-stone-700">{t('menu:student.noItems')}</p>}
    </div>
  );
}

const EMPTY_ITEM_FORM = {
  id: null,
  nameEn: '',
  nameHi: '',
  descriptionEn: '',
  descriptionHi: '',
  categoryId: '',
  priceInr: '',
  isAvailable: true,
  isHidden: false,
  trackInventory: false,
  stockQuantity: '0',
  existingImageUrl: null,
  existingImagePath: null,
  removeImage: false
};

function MenuItemsTab({ shopId, categories, items, canEdit, lang, t, onFeedback, onReload }) {
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_ITEM_FORM);
  const [imageFile, setImageFile] = useState(null);
  const [saving, setSaving] = useState(false);

  function openNew() {
    setForm({
      ...EMPTY_ITEM_FORM,
      categoryId: categories[0]?.id || ''
    });
    setImageFile(null);
    setShowForm(true);
    onFeedback(null);
  }

  function openEdit(item) {
    setForm({
      id: item.id,
      nameEn: item.name_en,
      nameHi: item.name_hi,
      descriptionEn: item.description_en || '',
      descriptionHi: item.description_hi || '',
      categoryId: item.category_id || '',
      priceInr: paiseToRupeesInput(item.price_paise),
      isAvailable: item.is_available,
      isHidden: item.is_hidden,
      trackInventory: item.track_inventory,
      stockQuantity: String(item.inventory?.stock_quantity ?? 0),
      existingImageUrl: item.image_url,
      existingImagePath: item.image_path,
      removeImage: false
    });
    setImageFile(null);
    setShowForm(true);
    onFeedback(null);
  }

  function handleFileChange(e) {
    const file = e.target.files?.[0] || null;
    if (!file) {
      setImageFile(null);
      return;
    }
    const check = validateFoodImageFile(file);
    if (!check.ok) {
      onFeedback({ ok: false, text: t(`errors:${check.code}`) });
      e.target.value = '';
      return;
    }
    onFeedback(null);
    setImageFile(file);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    onFeedback(null);

    const parsed = validateFoodItemInput({
      nameEn: form.nameEn,
      nameHi: form.nameHi,
      descriptionEn: form.descriptionEn,
      descriptionHi: form.descriptionHi,
      categoryId: form.categoryId || null,
      priceInr: form.priceInr,
      isAvailable: form.isAvailable,
      isHidden: form.isHidden,
      trackInventory: form.trackInventory,
      stockQuantity: form.stockQuantity
    });

    if (!parsed.ok) {
      onFeedback({ ok: false, text: t(`errors:${parsed.code}`) });
      return;
    }

    setSaving(true);
    const { error } = await saveFoodItemWithOptionalImage({
      shopId,
      itemId: form.id,
      categoryId: parsed.data.categoryId,
      nameEn: parsed.data.nameEn,
      nameHi: parsed.data.nameHi,
      descriptionEn: parsed.data.descriptionEn,
      descriptionHi: parsed.data.descriptionHi,
      pricePaise: parsed.data.pricePaise,
      existingImageUrl: form.existingImageUrl,
      existingImagePath: form.existingImagePath,
      removeImage: form.removeImage,
      imageFile,
      isAvailable: parsed.data.isAvailable,
      isHidden: parsed.data.isHidden,
      trackInventory: parsed.data.trackInventory,
      stockQuantity: parsed.data.stockQuantity
    });
    setSaving(false);

    if (error) {
      onFeedback({ ok: false, text: resolveMenuError(error, t) });
      return;
    }

    setShowForm(false);
    onFeedback({ ok: true, text: t('common:saved') });
    await onReload();
  }

  async function handleArchive(item) {
    if (!window.confirm(t('menu:items.confirmArchive'))) return;
    const { error } = await archiveFoodItem(item);
    if (error) {
      onFeedback({ ok: false, text: resolveMenuError(error, t) });
      return;
    }
    onFeedback({ ok: true, text: t('common:saved') });
    await onReload();
  }

  return (
    <div className="space-y-4">
      {canEdit && !showForm && (
        <button
          type="button"
          onClick={openNew}
          className="min-h-12 rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-800"
        >
          {t('menu:items.addBtn')}
        </button>
      )}

      {canEdit && showForm && (
        <form
          onSubmit={handleSubmit}
          className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
        >
          <h3 className="text-lg font-bold text-slate-900">
            {form.id ? t('menu:items.editTitle') : t('menu:items.addTitle')}
          </h3>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-slate-700">
                {t('menu:items.nameEn')}
              </label>
              <input
                type="text"
                required
                value={form.nameEn}
                onChange={(e) => setForm({ ...form, nameEn: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">
                {t('menu:items.nameHi')}
              </label>
              <input
                type="text"
                required
                value={form.nameHi}
                onChange={(e) => setForm({ ...form, nameHi: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">
                {t('menu:items.descEn')}
              </label>
              <textarea
                rows={2}
                value={form.descriptionEn}
                onChange={(e) => setForm({ ...form, descriptionEn: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">
                {t('menu:items.descHi')}
              </label>
              <textarea
                rows={2}
                value={form.descriptionHi}
                onChange={(e) => setForm({ ...form, descriptionHi: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">
                {t('menu:items.category')}
              </label>
              <select
                value={form.categoryId}
                onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="">{t('menu:items.uncategorized')}</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                  {getLocalizedText(cat, 'name_en', 'name_hi', lang)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">
                {t('menu:items.priceInr')}
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={form.priceInr}
                onChange={(e) => setForm({ ...form, priceInr: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
            <label className="block text-sm font-medium text-slate-700">
              {t('menu:items.imageLabel')}
            </label>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handleFileChange}
              className="block w-full text-sm text-slate-600"
            />
            {form.existingImageUrl && !form.removeImage && !imageFile && (
              <div className="flex items-center gap-3 pt-2">
                <img
                  src={form.existingImageUrl}
                  alt={form.nameEn}
                  className="h-14 w-14 rounded-lg object-cover"
                />
                <button
                  type="button"
                  onClick={() => setForm({ ...form, removeImage: true })}
                  className="text-xs font-semibold text-red-700 hover:underline"
                >
                  {t('menu:items.removeImage')}
                </button>
              </div>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
              <input
                type="checkbox"
                checked={form.isAvailable}
                onChange={(e) => setForm({ ...form, isAvailable: e.target.checked })}
                className="h-5 w-5"
              />
              {t('menu:items.isAvailable')}
            </label>

            <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
              <input
                type="checkbox"
                checked={form.isHidden}
                onChange={(e) => setForm({ ...form, isHidden: e.target.checked })}
                className="h-5 w-5"
              />
              {t('menu:items.isHidden')}
            </label>

            <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
              <input
                type="checkbox"
                checked={form.trackInventory}
                onChange={(e) => setForm({ ...form, trackInventory: e.target.checked })}
                className="h-5 w-5"
              />
              {t('menu:items.trackInventory')}
            </label>
          </div>

          {form.trackInventory && (
            <div className="max-w-xs">
              <label className="block text-sm font-medium text-slate-700">
                {t('menu:items.stockQuantity')}
              </label>
              <input
                type="number"
                min={0}
                required
                value={form.stockQuantity}
                onChange={(e) => setForm({ ...form, stockQuantity: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              {Number(form.stockQuantity) === 0 && (
                <p className="mt-1 text-xs text-amber-800">{t('menu:items.stockZeroNote')}</p>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-3">
            <button
              type="submit"
              disabled={saving}
              className="min-h-12 rounded-lg bg-blue-700 px-5 py-2 text-sm font-bold text-white hover:bg-blue-800 disabled:bg-slate-300"
            >
              {saving ? t('common:saving') : t('menu:items.saveBtn')}
            </button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="min-h-12 rounded-lg border border-slate-300 px-5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
            >
              {t('menu:items.cancelBtn')}
            </button>
          </div>
        </form>
      )}

      {items.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          {t('menu:items.empty')}
        </div>
      ) : (
        <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
          {items.map((item) => (
            <div
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-4 p-4"
            >
              <div className="flex items-center gap-3">
                {item.image_url ? (
                  <img
                    src={item.image_url}
                    alt={getLocalizedText(item, 'name_en', 'name_hi', lang)}
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                    className="h-14 w-14 rounded-lg border border-slate-200 object-cover"
                  />
                ) : (
                  <div className="flex h-14 w-14 items-center justify-center rounded-lg bg-slate-100 text-xs font-semibold text-slate-400">
                    IMG
                  </div>
                )}
                <div>
                  <p className="font-bold text-slate-900">
                    {getLocalizedText(item, 'name_en', 'name_hi', lang)}
                  </p>
                  <p className="text-xs text-slate-600">
                    {formatCurrencyPaise(item.price_paise, lang)} •{' '}
                    {item.food_categories
                      ? getLocalizedText(item.food_categories, 'name_en', 'name_hi', lang)
                      : t('menu:items.uncategorized')}
                  </p>
                </div>
              </div>

              {canEdit && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => openEdit(item)}
                    className="min-h-10 rounded-lg border border-slate-300 px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                  >
                    {t('menu:items.editBtn')}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleArchive(item)}
                    className="min-h-10 rounded-lg border border-red-300 px-3.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                  >
                    {t('menu:items.archiveBtn')}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const EMPTY_CAT_FORM = {
  id: null,
  nameEn: '',
  nameHi: '',
  descriptionEn: '',
  descriptionHi: '',
  sortOrder: '0',
  isActive: true
};

function CategoriesTab({ shopId, categories, canEdit, lang, t, onFeedback, onReload }) {
  const [form, setForm] = useState(EMPTY_CAT_FORM);
  const [saving, setSaving] = useState(false);

  async function handleSave(e) {
    e.preventDefault();
    onFeedback(null);

    const parsed = validateCategoryInput({
      nameEn: form.nameEn,
      nameHi: form.nameHi,
      descriptionEn: form.descriptionEn,
      descriptionHi: form.descriptionHi,
      sortOrder: form.sortOrder
    });

    if (!parsed.ok) {
      onFeedback({ ok: false, text: t(`errors:${parsed.code}`) });
      return;
    }

    setSaving(true);
    const { error } = await saveShopCategory({
      shopId,
      categoryId: form.id,
      nameEn: parsed.data.nameEn,
      nameHi: parsed.data.nameHi,
      descriptionEn: parsed.data.descriptionEn,
      descriptionHi: parsed.data.descriptionHi,
      sortOrder: parsed.data.sortOrder,
      isActive: form.isActive
    });
    setSaving(false);

    if (error) {
      onFeedback({ ok: false, text: resolveMenuError(error, t) });
      return;
    }

    setForm(EMPTY_CAT_FORM);
    onFeedback({ ok: true, text: t('common:saved') });
    await onReload();
  }

  async function handleToggleActive(cat) {
    const { error } = await saveShopCategory({
      shopId,
      categoryId: cat.id,
      nameEn: cat.name_en,
      nameHi: cat.name_hi,
      descriptionEn: cat.description_en || '',
      descriptionHi: cat.description_hi || '',
      sortOrder: cat.sort_order,
      isActive: !cat.is_active
    });
    if (error) {
      onFeedback({ ok: false, text: resolveMenuError(error, t) });
      return;
    }
    await onReload();
  }

  async function handleArchive(cat) {
    if (!window.confirm(t('menu:categories.confirmArchive'))) return;
    const { error } = await archiveShopCategory(cat.id);
    if (error) {
      onFeedback({ ok: false, text: resolveMenuError(error, t) });
      return;
    }
    await onReload();
  }

  return (
    <div className="space-y-5">
      {canEdit && (
        <form
          onSubmit={handleSave}
          className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
        >
          <h3 className="text-base font-bold text-slate-900">
            {form.id ? t('menu:categories.editTitle') : t('menu:categories.addTitle')}
          </h3>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-slate-700">
                {t('menu:categories.nameEn')}
              </label>
              <input
                type="text"
                required
                value={form.nameEn}
                onChange={(e) => setForm({ ...form, nameEn: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">
                {t('menu:categories.nameHi')}
              </label>
              <input
                type="text"
                required
                value={form.nameHi}
                onChange={(e) => setForm({ ...form, nameHi: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">
                {t('menu:categories.descEn')}
              </label>
              <input
                type="text"
                value={form.descriptionEn}
                onChange={(e) => setForm({ ...form, descriptionEn: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">
                {t('menu:categories.descHi')}
              </label>
              <input
                type="text"
                value={form.descriptionHi}
                onChange={(e) => setForm({ ...form, descriptionHi: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">
                {t('menu:categories.sortOrder')}
              </label>
              <input
                type="number"
                min={0}
                value={form.sortOrder}
                onChange={(e) => setForm({ ...form, sortOrder: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <label className="flex items-center gap-2 self-end pb-2 text-sm font-medium text-slate-700">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                className="h-5 w-5"
              />
              {t('menu:categories.isActive')}
            </label>
          </div>

          <div className="flex gap-3">
            <button
              type="submit"
              disabled={saving}
              className="min-h-11 rounded-lg bg-blue-700 px-5 py-2 text-sm font-bold text-white hover:bg-blue-800 disabled:bg-slate-300"
            >
              {saving ? t('common:saving') : t('menu:categories.saveBtn')}
            </button>
            {form.id && (
              <button
                type="button"
                onClick={() => setForm(EMPTY_CAT_FORM)}
                className="min-h-11 rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700"
              >
                {t('menu:items.cancelBtn')}
              </button>
            )}
          </div>
        </form>
      )}

      {categories.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          {t('menu:categories.empty')}
        </div>
      ) : (
        <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
          {categories.map((cat) => (
            <div key={cat.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div>
                <p className="font-bold text-slate-900">
                    {getLocalizedText(cat, 'name_en', 'name_hi', lang)}
                </p>
                <p className="text-xs text-slate-600">
                  {cat.is_active ? t('menu:status.active') : t('menu:status.inactive')}
                </p>
              </div>
              {canEdit && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleToggleActive(cat)}
                    className={`min-h-10 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                      cat.is_active
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {cat.is_active ? t('menu:status.active') : t('menu:status.inactive')}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setForm({
                        id: cat.id,
                        nameEn: cat.name_en,
                        nameHi: cat.name_hi,
                        descriptionEn: cat.description_en || '',
                        descriptionHi: cat.description_hi || '',
                        sortOrder: String(cat.sort_order),
                        isActive: cat.is_active
                      })
                    }
                    className="min-h-10 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                  >
                    {t('menu:items.editBtn')}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleArchive(cat)}
                    className="min-h-10 rounded-lg border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                  >
                    {t('menu:categories.archiveBtn')}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
