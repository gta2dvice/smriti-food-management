import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import BackButton from '../components/common/BackButton.jsx';
import DisplayPreferences from '../components/common/DisplayPreferences.jsx';
import { getLocalizedText } from '../i18n/localizedContent.js';
import { supabase } from '../lib/supabase.js';
import { FoodPollsTab } from './shopkeeper/ShopkeeperMenuPage.jsx';

export default function AdminFoodPollsPage() {
  const { t, i18n } = useTranslation(['admin', 'menu', 'common']);
  const [shops, setShops] = useState([]);
  const [shopId, setShopId] = useState('');
  const [feedback, setFeedback] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    if (!supabase) {
      setLoading(false);
      setFeedback({ ok: false, text: t('menu:polls.loadError') });
      return () => { active = false; };
    }
    supabase.from('shops').select('id, name_en, name_hi').eq('is_active', true).order('name_en')
      .then(({ data, error }) => {
        if (!active) return;
        setShops(data || []);
        setShopId((previous) => data?.some((shop) => shop.id === previous) ? previous : data?.[0]?.id || '');
        if (error) setFeedback({ ok: false, text: t('menu:polls.loadError') });
        setLoading(false);
      });
    return () => { active = false; };
  }, [t]);

  return (
    <main className="min-h-screen bg-stone-50 px-4 py-6 sm:px-6 sm:py-8">
      <div className="mx-auto max-w-5xl space-y-5">
        <header className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-stone-200 bg-white p-5 sm:p-7">
          <div className="min-w-0">
            <div className="mb-4"><BackButton to="/admin" /></div>
            <p className="text-sm font-semibold text-emerald-800">{t('admin:dashboard.eyebrow')}</p>
            <h1 className="mt-1 text-2xl font-bold text-stone-950 sm:text-3xl">{t('admin:dashboard.pollsTitle')}</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-stone-600">{t('admin:dashboard.pollsDescription')}</p>
          </div>
          <DisplayPreferences />
        </header>

        <section className="rounded-xl border border-stone-200 bg-white p-4 sm:p-5">
          <label className="block max-w-md text-sm font-semibold text-stone-800">{t('menu:polls.chooseCanteen')}
            <select id="admin-poll-shop" name="shopId" value={shopId} onChange={(event) => setShopId(event.target.value)} disabled={loading || shops.length === 0} className="mt-1 min-h-11 w-full rounded-lg border border-stone-300 bg-white px-3 text-base">
              {shops.map((shop) => <option key={shop.id} value={shop.id}>{getLocalizedText(shop, 'name_en', 'name_hi', i18n.language)}</option>)}
            </select>
          </label>
          {!loading && shops.length === 0 && <p className="mt-3 text-sm text-stone-600">{t('menu:polls.noCanteens')}</p>}
        </section>

        {feedback && <p role={feedback.ok ? 'status' : 'alert'} className={`rounded-lg border px-4 py-3 text-sm ${feedback.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-950' : 'border-red-200 bg-red-50 text-red-950'}`}>{feedback.text}</p>}
        {loading ? <p className="rounded-xl border border-stone-200 bg-white p-5 text-sm text-stone-700">{t('common:loading')}</p> : shopId && <FoodPollsTab shopId={shopId} canEdit lang={i18n.language} t={t} onFeedback={setFeedback} />}
      </div>
    </main>
  );
}
