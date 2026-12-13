import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatNumber } from '../../i18n/formatters.js';
import { getLocalizedText } from '../../i18n/localizedContent.js';
import { formatOrderToken } from '../../lib/orderToken.js';

const reasons = ['unavailable', 'busy', 'closing', 'other'];

export default function RejectOrderDialog({ order, onCancel, onConfirm, isOnline }) {
  const { t, i18n } = useTranslation(['shopkeeper', 'orders', 'common']);
  const dialog = useRef(null);
  const title = useId();
  const inputName = useId();
  const [reason, setReason] = useState('');
  const [other, setOther] = useState('');
  const [selected, setSelected] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState(false);
  const language = i18n.language;
  const items = order.order_items || [];
  const name = (item) => getLocalizedText(item, 'name_snapshot_en', 'name_snapshot_hi', language);
  const disabled = submitting || !isOnline || !reason
    || (reason === 'other' && other.trim().length < 2)
    || (reason === 'unavailable' && selected.length === 0);

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  async function submit(event) {
    event.preventDefault();
    if (disabled) return;
    const unavailable = reason === 'unavailable';
    const reasonText = unavailable
      ? t('shopkeeper:rejection.unavailableSummary', {
        items: new Intl.ListFormat(language).format(items.filter((item) => selected.includes(item.food_item_id)).map(name))
      })
      : reason === 'other' ? other.trim() : t(`shopkeeper:rejection.reasons.${reason}`);
    setSubmitting(true);
    setFailed(false);
    try {
      if (await onConfirm(reasonText, unavailable ? selected : [])) {
        onCancel();
        return;
      }
    } catch {
      // Keep the selection available for retry.
    }
    setFailed(true);
    setSubmitting(false);
  }

  return (
    <dialog ref={dialog} aria-labelledby={title}
      onCancel={(event) => { event.preventDefault(); if (!submitting) onCancel(); }}
      className="fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-1.5rem)] max-w-md overflow-y-auto rounded-2xl border border-stone-200 bg-white p-4 text-stone-950 shadow-xl backdrop:bg-black/55 sm:p-6">
      <form onSubmit={submit} className="space-y-4">
        <h2 id={title} className="text-xl font-bold">{t('orders:shopkeeper.rejectBtn')} {formatOrderToken(order)}</h2>
        <fieldset disabled={submitting} className="grid gap-2">
          <legend className="mb-2 font-semibold">{t('shopkeeper:rejection.chooseReason')}</legend>
          {reasons.map((option) => (
            <label key={option} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border border-stone-200 px-3 py-2 font-semibold">
              <input type="radio" name={inputName} value={option} checked={reason === option}
                onChange={() => setReason(option)} className="h-5 w-5 shrink-0 accent-emerald-700" />
              {t(`shopkeeper:rejection.reasons.${option}`)}
            </label>
          ))}
        </fieldset>
        {reason === 'unavailable' && (
          <fieldset disabled={submitting} className="grid gap-2">
            <legend className="mb-2 font-semibold">{t('shopkeeper:rejection.chooseItems')}</legend>
            {items.map((item) => (
              <label key={item.id} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border border-stone-200 px-3 py-2">
                <input type="checkbox" value={item.food_item_id} checked={selected.includes(item.food_item_id)}
                  onChange={({ target }) => setSelected((ids) => target.checked
                    ? [...ids, item.food_item_id] : ids.filter((id) => id !== item.food_item_id))}
                  className="h-5 w-5 shrink-0 accent-emerald-700" />
                <span className="break-words"><strong>{formatNumber(item.quantity, language)}×</strong> {name(item)}</span>
              </label>
            ))}
            <p className="text-sm text-stone-700">{t('shopkeeper:rejection.availabilityNotice')}</p>
          </fieldset>
        )}
        {reason === 'other' && (
          <label className="grid gap-2 font-semibold">
            {t('shopkeeper:rejection.reasons.other')}
            <textarea value={other} onChange={(event) => setOther(event.target.value)} disabled={submitting}
              minLength={2} required rows={2} className="w-full rounded-lg border border-stone-300 bg-white p-2" />
          </label>
        )}
        <p className="text-sm text-stone-700">{t('orders:shopkeeper.rejectConfirm')}</p>
        {failed && <p role="alert" className="text-sm font-semibold text-red-900">{t('shopkeeper:rejection.failed')}</p>}
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={onCancel} disabled={submitting} className="min-h-12 rounded-lg border border-stone-300 px-2 font-bold">{t('common:cancel')}</button>
          <button type="submit" disabled={disabled} className="min-h-12 rounded-lg bg-red-700 px-2 font-bold text-white hover:bg-red-800 disabled:opacity-50">
            {submitting ? t('common:saving') : t('shopkeeper:rejection.confirm')}
          </button>
        </div>
      </form>
    </dialog>
  );
}
