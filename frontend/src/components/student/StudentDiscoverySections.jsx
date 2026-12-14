import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatCurrencyPaise } from '../../i18n/formatters.js';
import { getLocalizedText } from '../../i18n/localizedContent.js';
import { getDemoMenuImage } from '../../lib/demoMenuImages.js';
import { getSmartFoodPairings } from '../../lib/smartFoodPairings.js';
import { fetchPopularCampusItems } from '../../services/studentFeatureService.js';

export function PopularCampusSection({ shopId, items, onAdd }) {
  const { t, i18n } = useTranslation(['student', 'orders']);
  const [state, setState] = useState({ loading: true, ids: [] });

  useEffect(() => {
    if (!shopId) { setState({ loading: false, ids: [] }); return undefined; }
    let active = true;
    fetchPopularCampusItems(shopId).then(({ data, error }) => {
      if (active) setState({ loading: false, ids: error ? [] : Array.isArray(data) ? data.map((entry) => entry.food_item_id) : [] });
    }).catch(() => { if (active) setState({ loading: false, ids: [] }); });
    return () => { active = false; };
  }, [shopId]);

  const popularItems = useMemo(() => state.ids.map((id) => items.find((item) => item.id === id)).filter((item) => item?.is_available === true), [items, state.ids]);
  if (state.loading || popularItems.length === 0) return null;

  return <section className="min-w-0 space-y-2" aria-labelledby="popular-campus-heading">
    <div className="flex items-baseline justify-between gap-2">
      <h2 id="popular-campus-heading" className="text-base font-bold text-stone-950">{t('student:popular.title')}</h2>
      <p className="text-xs text-stone-600">{t('student:popular.basis')}</p>
    </div>
    <div className="no-scrollbar flex min-w-0 gap-3 overflow-x-auto pb-1">
      {popularItems.slice(0, 8).map((item) => {
        const image = item.image_url || getDemoMenuImage(item.name_en);
        return <article key={item.id} className="flex w-52 shrink-0 items-center gap-2 rounded-xl border border-stone-200 bg-white p-2.5">
          {image && <img src={image} alt="" loading="lazy" decoding="async" className="h-12 w-12 shrink-0 rounded-lg object-cover" />}
          <div className="min-w-0 flex-1"><h3 className="truncate text-sm font-semibold text-stone-950">{getLocalizedText(item, 'name_en', 'name_hi', i18n.language)}</h3><p className="text-sm font-bold tabular-nums text-emerald-900">{formatCurrencyPaise(item.price_paise, i18n.language)}</p></div>
          <button type="button" onClick={() => onAdd(item)} aria-label={t('orders:cart.addPopularItem', { name: getLocalizedText(item, 'name_en', 'name_hi', i18n.language) })} className="inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-800 text-xl font-semibold text-white hover:bg-emerald-900">+</button>
        </article>;
      })}
    </div>
  </section>;
}

export function SmartFoodPairings({ anchorItems, items, cartItems = [], mode = 'detail', cartTotalPaise = 0, onAddItem, onAddCombination }) {
  const { t, i18n } = useTranslation(['student', 'orders']);
  const suggestions = useMemo(() => getSmartFoodPairings(items, anchorItems, cartItems), [anchorItems, cartItems, items]);
  if (!suggestions.length) return null;

  return <section className="space-y-2 border-t border-stone-200 pt-3" aria-label={t('student:pairings.title')}>
    <div><h3 className="text-sm font-bold text-stone-950">{t('student:pairings.title')}</h3><p className="mt-0.5 text-xs leading-5 text-stone-600">{t('student:pairings.subtitle')}</p></div>
    <ul className="space-y-2">
      {suggestions.map(({ item, anchor, combinedPricePaise }) => {
        const name = getLocalizedText(item, 'name_en', 'name_hi', i18n.language);
        const image = item.image_url || getDemoMenuImage(item.name_en);
        const anchorInCart = cartItems.some((entry) => entry.id === anchor.id);
        return <li key={`${anchor.id}:${item.id}`} className="flex min-w-0 items-center gap-2 rounded-lg bg-stone-50 p-2">
          {image && <img src={image} alt="" loading="lazy" decoding="async" className="h-10 w-10 shrink-0 rounded-md object-cover" />}
          <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-stone-900">{name}</p><p className="text-xs text-stone-600">{mode === 'detail'
            ? t('student:pairings.combinedPrice', { amount: formatCurrencyPaise(combinedPricePaise, i18n.language) })
            : t('student:pairings.cartPrice', { amount: formatCurrencyPaise(Number(cartTotalPaise) + Number(item.price_paise), i18n.language) })}</p></div>
          {mode === 'detail' && <div className="flex shrink-0 gap-1.5">
            <button type="button" onClick={() => onAddItem(item)} className="min-h-10 rounded-lg border border-emerald-800 px-2 text-xs font-semibold text-emerald-900">{t('student:pairings.addItem')}</button>
            <button type="button" onClick={() => onAddCombination(anchorInCart ? [{ item, quantity: 1 }] : [{ item: anchor, quantity: 1 }, { item, quantity: 1 }])} className="min-h-10 rounded-lg bg-emerald-800 px-2 text-xs font-semibold text-white">{t('student:pairings.addPair')}</button>
          </div>}
          {mode === 'cart' && <button type="button" onClick={() => onAddItem(item)} className="min-h-10 shrink-0 rounded-lg bg-emerald-800 px-2 text-xs font-semibold text-white">{t('student:pairings.addItem')}</button>}
        </li>;
      })}
    </ul>
  </section>;
}
