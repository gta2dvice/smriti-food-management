import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase } from '../../lib/supabase.js';
import { getLocalizedText } from '../../i18n/localizedContent.js';
import { formatCurrencyPaise, formatNumber } from '../../i18n/formatters.js';
import { fetchPublicShopWorkload } from '../../services/menuService.js';
import { fetchDailySummary } from '../../services/orderService.js';

export default function AdminOperations() {
  const { t, i18n } = useTranslation(['admin', 'student', 'common']);
  const [snapshot, setSnapshot] = useState(null);
  const [shopId, setShopId] = useState('');
  const [summary, setSummary] = useState(undefined);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const lang = i18n.language;

  useEffect(() => {
    let active = true;
    async function load() {
      const [shops, workload, surplus, email, audit] = await Promise.all([
        supabase.from('shops').select('id, name_en, name_hi, is_active, pickup_email_enabled').order('name_en'),
        fetchPublicShopWorkload(),
        supabase.rpc('get_admin_surplus_analytics'),
        supabase.rpc('get_pickup_ticket_email_counts'),
        supabase.from('audit_logs').select('id', { count: 'exact', head: true })
          .gte('created_at', new Date(Date.now() - 86_400_000).toISOString())
      ]);
      if (!active) return;
      setSnapshot({ shops, workload, surplus, email, audit });
      setShopId(shops.data?.[0]?.id || '');
    }
    load();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!shopId) return;
    let active = true;
    fetchDailySummary(shopId).then(({ data, error }) => {
      if (active) setSummary(error ? null : data);
    });
    return () => { active = false; };
  }, [shopId]);

  const shop = snapshot?.shops.data?.find((entry) => entry.id === shopId);
  const workload = snapshot?.workload.data?.shops.find((entry) => entry.shop_id === shopId);

  async function setEmailEnabled(event) {
    const value = event.target.checked;
    setSaving(true);
    setSaveFailed(false);
    try {
      const { data, error } = await supabase.from('shops').update({ pickup_email_enabled: value })
        .eq('id', shop.id).select('id, pickup_email_enabled').single();
      if (error) throw error;
      setSnapshot((current) => ({
        ...current,
        shops: { ...current.shops, data: current.shops.data.map((entry) => entry.id === data.id ? { ...entry, ...data } : entry) }
      }));
    } catch {
      setSaveFailed(true);
    } finally {
      setSaving(false);
    }
  }

  const money = (value) => formatCurrencyPaise(value, lang);
  const count = (value) => formatNumber(value, lang);
  if (!snapshot) return <p role="status">{t('common:loading')}</p>;

  return (
    <section className="space-y-3" aria-label={t('operations.title')}>
      <div className="rounded-xl border border-stone-200 bg-white p-4">
        <h2 className="font-bold text-stone-950">{t('operations.canteens')}</h2>
        {snapshot.shops.data?.length > 0 ? (
          <label className="mt-2 flex flex-wrap items-center gap-2 text-sm text-stone-700">
            {t('operations.selectCanteen')}
            <select value={shopId} onChange={(event) => { setSummary(undefined); setSaveFailed(false); setShopId(event.target.value); }}
              className="min-h-11 max-w-full rounded-lg border border-stone-300 bg-white px-3">
              {snapshot.shops.data.map((entry) => <option key={entry.id} value={entry.id}>
                {getLocalizedText(entry, 'name_en', 'name_hi', lang)}{entry.is_active ? '' : ` · ${t('operations.inactive')}`}
              </option>)}
            </select>
          </label>
        ) : <p className="text-sm text-stone-600">{t(snapshot.shops.error ? 'operations.unavailable' : 'operations.noCanteens')}</p>}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <OperationsCard title={t('operations.financial')} fallback={t(summary === undefined && shop ? 'common:loading' : 'operations.unavailable')}
          metrics={summary && [[t('operations.netCollected'), money(summary.net_collected_paise)], [t('operations.refunds'), money(summary.refund_amount_paise)]]} />
        <OperationsCard title={t('operations.kitchen')} fallback={t('operations.unavailable')}
          metrics={workload && [[t('operations.preparing'), count(workload.prep_order_count)], [t('operations.pickup'), count(workload.pickup_order_count)]]} />
        <OperationsCard title={t('operations.sustainability')} fallback={t('operations.unavailable')}
          metrics={snapshot.surplus.data && [[t('operations.unitsSold'), count(snapshot.surplus.data.units_sold)], [t('operations.studentSavings'), money(snapshot.surplus.data.student_savings_paise)]]} />
        <OperationsCard title={t('operations.email')} fallback={t('operations.unavailable')}
          metrics={snapshot.email.data?.length === 0 ? [[t('operations.noEmailActivity'), null]] : snapshot.email.data?.map((row) => [t(`student:ticketEmail.labels.${row.status}`), count(row.total)])} />
        <OperationsCard title={t('operations.security')} fallback={t('operations.unavailable')}
          metrics={snapshot.audit.count != null ? [[t('operations.auditEvents'), count(snapshot.audit.count)]] : null} />
        <div className="rounded-xl border border-stone-200 bg-white p-4">
          <h3 className="font-bold text-stone-950">{t('operations.settings')}</h3>
          {shop && <label className="flex min-h-11 items-center gap-2 text-sm text-stone-700">
            <input type="checkbox" className="h-4 w-4 accent-emerald-800" checked={shop.pickup_email_enabled} disabled={saving} onChange={setEmailEnabled} />
            {t('operations.enableEmail')}
          </label>}
          {saveFailed && <p role="alert" className="text-sm text-red-800">{t('operations.saveFailed')}</p>}
        </div>
      </div>
    </section>
  );
}

function OperationsCard({ title, fallback, metrics }) {
  return (
    <section className="rounded-xl border border-stone-200 bg-white p-4">
      <h3 className="font-bold text-stone-950">{title}</h3>
      {metrics ? <dl className="mt-2 space-y-1 text-sm text-stone-700">
        {metrics.map(([label, value]) => <div key={label} className="flex justify-between gap-3"><dt>{label}</dt><dd className="font-semibold">{value ?? '—'}</dd></div>)}
      </dl> : <p className="mt-2 text-sm text-stone-600">{fallback}</p>}
    </section>
  );
}
