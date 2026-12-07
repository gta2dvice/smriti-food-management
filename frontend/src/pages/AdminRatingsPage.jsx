import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { getLocalizedText } from '../i18n/localizedContent.js';
import BackButton from '../components/common/BackButton.jsx';
import DisplayPreferences from '../components/common/DisplayPreferences.jsx';
import { formatDateTimeIST, formatNumber } from '../i18n/formatters.js';
import { fetchAdminRatingSummary, fetchAdminRatings } from '../services/orderService.js';

export default function AdminRatingsPage() {
  const { t, i18n } = useTranslation(['feedback', 'common']);
  const [ratings, setRatings] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const loadRatings = useCallback(async () => {
    setLoading(true);
    const [ratingResult, summaryResult] = await Promise.all([fetchAdminRatings(), fetchAdminRatingSummary()]);
    const requestError = ratingResult.error || summaryResult.error;
    setError(Boolean(requestError));
    setRatings(ratingResult.error ? [] : ratingResult.data || []);
    setSummary(summaryResult.error ? null : summaryResult.data);
    setLoading(false);
  }, []);

  useEffect(() => { loadRatings(); }, [loadRatings]);

  return (
    <main className="min-h-screen bg-stone-50 px-4 py-6 sm:px-6 sm:py-8">
      <div className="mx-auto max-w-5xl space-y-6">
        <header className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-stone-200 bg-white p-5 sm:p-7">
          <div className="min-w-0">
            <div className="mb-4"><BackButton to="/admin" /></div>
            <nav aria-label="Admin navigation" className="mb-4 flex flex-wrap items-center gap-2 text-sm text-stone-600">
              <Link to="/admin" className="min-h-11 inline-flex items-center hover:text-emerald-800">{t('common:appName')}</Link>
              <span aria-hidden="true">/</span><span className="font-semibold text-stone-900">{t('feedback:title')}</span>
            </nav>
            <p className="text-sm font-semibold text-emerald-800">{t('feedback:title')}</p>
            <h1 className="mt-1 break-words text-2xl font-bold tracking-tight text-stone-950 sm:text-3xl">{t('feedback:subtitle')}</h1>
          </div>
          <DisplayPreferences />
        </header>

        {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">{t('feedback:loadError')} <button type="button" onClick={loadRatings} className="ml-2 min-h-11 font-semibold underline">{t('common:refresh')}</button></div>}

        <section className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl border border-stone-200 bg-white p-5">
            <p className="text-sm font-medium text-stone-600">{t('feedback:average')}</p>
            <p className="mt-1 text-3xl font-bold text-stone-950">{loading ? '…' : summary?.average_rating ?? '—'}</p>
          </div>
          <div className="rounded-xl border border-stone-200 bg-white p-5">
            <p className="text-sm font-medium text-stone-600">{t('feedback:ratingCount')}</p>
            <p className="mt-1 text-3xl font-bold text-stone-950">{loading ? '…' : formatNumber(summary?.rating_count || 0, i18n.language)}</p>
          </div>
        </section>

        {loading ? (
          <div className="rounded-xl border border-stone-200 bg-white p-6 text-sm text-stone-600">{t('common:loading')}</div>
        ) : ratings.length === 0 ? (
          <div className="rounded-xl border border-stone-200 bg-white p-6 text-sm text-stone-600">{t('feedback:empty')}</div>
        ) : (
          <section aria-label={t('feedback:title')} className="space-y-3">
            {ratings.map((entry) => {
              const shop = Array.isArray(entry.orders?.shops) ? entry.orders.shops[0] : entry.orders?.shops;
              const shopName = getLocalizedText(shop, 'name_en', 'name_hi', i18n.language);
              return (
                <article key={entry.id} className="space-y-2 rounded-xl border border-stone-200 bg-white p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="break-words text-base font-bold text-stone-950">{shopName || t('feedback:shop')}</h2>
                      <p className="mt-1 text-sm text-stone-600">{t('feedback:order')} #{entry.orders?.order_number}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-lg font-bold text-amber-700" aria-label={t('feedback:starLabel', { count: entry.rating })}>{'★'.repeat(entry.rating)}{'☆'.repeat(5 - entry.rating)}</p>
                      <p className="text-xs text-stone-600">{formatDateTimeIST(entry.created_at, i18n.language)}</p>
                    </div>
                  </div>
                  <p className="break-words text-sm leading-6 text-stone-700">{entry.feedback || t('feedback:noFeedback')}</p>
                </article>
              );
            })}
          </section>
        )}
      </div>
    </main>
  );
}
