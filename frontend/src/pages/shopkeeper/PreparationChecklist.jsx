import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatNumber } from '../../i18n/formatters.js';
import { getLocalizedText } from '../../i18n/localizedContent.js';

export default function PreparationChecklist({ order, staffId }) {
  const { t, i18n } = useTranslation('shopkeeper');
  const items = order.order_items || [];
  const storageKey = `smriti:prepared:${staffId}:${order.id}`;
  const [checked, setChecked] = useState(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(storageKey));
      return new Set(Array.isArray(saved) ? saved : []);
    } catch {
      return new Set();
    }
  });

  function toggle(itemId) {
    const next = new Set(checked);
    if (next.has(itemId)) next.delete(itemId);
    else next.add(itemId);
    setChecked(next);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify([...next]));
    } catch {
      // The checklist works for this visit if storage is unavailable.
    }
  }

  if (!items.length) return null;
  const language = i18n.language;
  const prepared = items.filter(({ id }) => checked.has(id)).length;
  return (
    <fieldset className="mt-4 flex-1 rounded-xl border border-stone-200 bg-stone-50 px-3 pb-2">
      <legend className="px-1 text-base font-bold text-stone-950">{t('checklist.title')}</legend>
      <p aria-live="polite" className="mb-1 text-sm font-bold text-emerald-900">
        {t('checklist.progress', { prepared: formatNumber(prepared, language), total: formatNumber(items.length, language) })}
      </p>
      <ul className="divide-y divide-stone-200">
        {items.map((item) => {
          const isPrepared = checked.has(item.id);
          return (
            <li key={item.id}>
              <label className="flex min-h-14 cursor-pointer items-center gap-3 rounded-md py-2 focus-within:ring-2 focus-within:ring-emerald-700">
                <input type="checkbox" checked={isPrepared} onChange={() => toggle(item.id)} className="peer sr-only" />
                <span aria-hidden="true" className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border-2 border-stone-400 text-xl font-black text-emerald-900 peer-checked:border-emerald-700 peer-checked:bg-emerald-100">{isPrepared && '✓'}</span>
                <span className="shrink-0 text-2xl font-extrabold tabular-nums text-stone-950">{formatNumber(item.quantity, language)}×</span>
                <span className={`min-w-0 break-words font-semibold text-stone-900 ${isPrepared ? 'line-through' : ''}`}>{getLocalizedText(item, 'name_snapshot_en', 'name_snapshot_hi', language)}</span>
              </label>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
