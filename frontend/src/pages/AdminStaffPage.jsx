import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { supabase } from '../lib/supabase.js';
import { ROLES, ROLE_LABELS } from '../lib/roles.js';
import BackButton from '../components/common/BackButton.jsx';
import DisplayPreferences from '../components/common/DisplayPreferences.jsx';

const fieldClass = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-100';

export default function AdminStaffPage() {
  const { t, i18n } = useTranslation(['admin']);
  const [shops, setShops] = useState([]);
  const [staffList, setStaffList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const dialogRef = useRef(null);
  const addStaffTriggerRef = useRef(null);
  const submittingRef = useRef(false);
  const [form, setForm] = useState({ email: '', fullName: '', phone: '', password: '', shopId: '', staffRole: ROLES.SHOPKEEPER });
  const isHi = i18n.language === 'hi';

  const loadData = useCallback(async () => {
    if (!supabase) { setLoading(false); return; }
    setLoading(true);
    const [shopsRes, staffRes] = await Promise.all([
      supabase.from('shops').select('id, code, name_en, name_hi, is_active').order('name_en'),
      supabase.from('shop_staff').select('id, user_id, shop_id, staff_role, is_authorized, users!shop_staff_user_id_fkey(email, full_name, role), shops(name_en, name_hi)').order('created_at', { ascending: false })
    ]);
    setShops(shopsRes.data || []);
    setStaffList(staffRes.data || []);
    setForm((prev) => ({ ...prev, shopId: prev.shopId || shopsRes.data?.[0]?.id || '' }));
    setLoading(false);
    if (shopsRes.error || staffRes.error) setFeedback({ ok: false, text: t('admin:staff.loadError') });
  }, [t]);

  useEffect(() => { loadData(); }, [loadData]);

  submittingRef.current = submitting;

  useEffect(() => {
    if (!showForm) return undefined;
    const opener = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    const handleDialogKey = (event) => {
      if (event.key === 'Escape' && !submittingRef.current) {
        setShowForm(false);
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(dialogRef.current?.querySelectorAll(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
      ) || []);
      if (!focusable.length) return;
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
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', handleDialogKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleDialogKey);
      if (opener?.isConnected && typeof opener.focus === 'function') opener.focus();
    };
  }, [showForm]);

  async function handleProvision(e) {
    e.preventDefault();
    if (!supabase) return;
    setFeedback(null); setSubmitting(true);
    const { data, error } = await supabase.functions.invoke('admin-manage-staff', { body: {
      action: 'provision_staff', email: form.email, full_name: form.fullName,
      phone: form.phone || undefined, password: form.password || undefined,
      shop_id: form.shopId, staff_role: form.staffRole, is_authorized: true
    } });
    setSubmitting(false);
    if (error || data?.error) { setFeedback({ ok: false, text: t('admin:staff.provisionError') }); return; }
    setFeedback({ ok: true, text: t('admin:staff.provisionSuccess') });
    setForm((prev) => ({ ...prev, email: '', fullName: '', phone: '', password: '' }));
    setShowForm(false);
    await loadData();
  }

  async function handleToggleAuthorization(row) {
    if (!supabase) return;
    if (row.is_authorized && !window.confirm(t('admin:staff.revokeConfirmation', {
      person: row.users?.full_name || row.users?.email || t('admin:staff.unnamed'),
      shop: (isHi ? row.shops?.name_hi : row.shops?.name_en) || row.shops?.name_en || t('admin:staff.shopSelect')
    }))) return;
    setFeedback(null); setBusyId(row.id);
    const { data, error } = await supabase.functions.invoke('admin-manage-staff', { body: {
      action: 'update_authorization', staff_id: row.id, is_authorized: !row.is_authorized
    } });
    setBusyId(null);
    if (error || data?.error) { setFeedback({ ok: false, text: t('admin:staff.authorizationError') }); return; }
    setFeedback({ ok: true, text: row.is_authorized ? t('admin:staff.authorizationRevoked') : t('admin:staff.authorizationRestored') });
    await loadData();
  }

  return <div className="min-h-screen bg-stone-50 px-4 py-6 sm:px-6 sm:py-8">
    <div className="mx-auto max-w-6xl space-y-6">
      <header className="rounded-2xl border border-stone-200 bg-white p-5 sm:p-7">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><BackButton to="/admin" /><DisplayPreferences /></div>
        <nav aria-label={t('admin:staff.navigationLabel')} className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-stone-600">
          <Link to="/admin/account" className="hover:text-emerald-800">{t('admin:staff.account')}</Link><span aria-hidden="true">/</span>
          <Link to="/admin" className="hover:text-emerald-800">{t('admin:staff.dashboard')}</Link><span aria-hidden="true">/</span>
          <span className="font-semibold text-stone-900">{t('admin:staff.breadcrumb')}</span>
        </nav>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div><p className="text-sm font-semibold text-emerald-800">{t('admin:staff.eyebrow')}</p><h1 className="mt-1 text-2xl font-bold tracking-tight text-stone-950 sm:text-3xl">{t('admin:staff.title')}</h1><p className="mt-2 max-w-2xl text-sm text-stone-600">{t('admin:staff.description')}</p></div>
          <button ref={addStaffTriggerRef} type="button" onClick={() => { setFeedback(null); setShowForm(true); }} className="min-h-11 rounded-lg bg-emerald-800 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900">{t('admin:staff.add')}</button>
        </div>
      </header>

      {feedback && <div role="status" className={`rounded-lg border px-4 py-3 text-sm ${feedback.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-200 bg-red-50 text-red-900'}`}>{feedback.text}</div>}

      <section className="overflow-hidden rounded-2xl border border-stone-200 bg-white">
        <div className="border-b border-stone-200 px-5 py-4 sm:px-6"><h2 className="font-semibold text-stone-950">Assigned staff <span className="ml-1 text-sm font-normal text-stone-500">{!loading && `(${staffList.length})`}</span></h2></div>
        {loading ? (
          <p className="px-5 py-10 text-center text-sm text-stone-500">{t('admin:staff.loading')}</p>
        ) : staffList.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <p className="font-semibold text-stone-900">{t('admin:staff.emptyTitle')}</p>
            <p className="mt-1 text-sm text-stone-600">{t('admin:staff.emptyDescription')}</p>
            <button ref={addStaffTriggerRef} type="button" onClick={() => setShowForm(true)} className="mt-4 min-h-11 rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white">{t('admin:staff.add')}</button>
          </div>
        ) : (
          <>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full text-left text-sm">
                <thead className="bg-stone-50 text-xs uppercase tracking-wide text-stone-500">
                  <tr>
                    <th className="px-6 py-3 font-semibold">{t('admin:staff.member')}</th>
                    <th className="px-4 py-3 font-semibold">{t('admin:staff.role')}</th>
                    <th className="px-4 py-3 font-semibold">{t('admin:staff.shop')}</th>
                    <th className="px-4 py-3 font-semibold">{t('admin:staff.access')}</th>
                    <th className="px-6 py-3 text-right font-semibold">{t('admin:staff.action')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {staffList.map((row) => (
                    <tr key={row.id}>
                      <td className="px-6 py-4">
                        <p className="font-semibold text-stone-900">{row.users?.full_name || t('admin:staff.unnamed')}</p>
                        <p className="mt-0.5 break-all text-stone-500">{row.users?.email || '—'}</p>
                      </td>
                      <td className="px-4 py-4 text-stone-700">{ROLE_LABELS[isHi ? 'hi' : 'en'][row.staff_role] || t('admin:staff.roleFallback')}</td>
                      <td className="px-4 py-4 text-stone-700">{(isHi ? row.shops?.name_hi : row.shops?.name_en) || row.shops?.name_en || '—'}</td>
                      <td className="px-4 py-4"><AccessBadge active={row.is_authorized} t={t} /></td>
                      <td className="px-6 py-4 text-right"><AccessAction t={t} row={row} busy={busyId === row.id} onClick={handleToggleAuthorization} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="divide-y divide-stone-100 lg:hidden">
              {staffList.map((row) => (
                <article key={row.id} className="space-y-3 p-4 sm:p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="break-words font-semibold text-stone-900">{row.users?.full_name || t('admin:staff.unnamed')}</p>
                      <p className="break-all text-sm text-stone-500">{row.users?.email || '—'}</p>
                    </div>
                    <AccessBadge active={row.is_authorized} t={t} />
                  </div>
                  <dl className="grid grid-cols-2 gap-3 text-sm">
                    <div><dt className="text-xs text-stone-500">{t('admin:staff.role')}</dt><dd className="mt-0.5 text-stone-800">{ROLE_LABELS[isHi ? 'hi' : 'en'][row.staff_role] || t('admin:staff.roleFallback')}</dd></div>
                    <div><dt className="text-xs text-stone-500">{t('admin:staff.shop')}</dt><dd className="mt-0.5 break-words text-stone-800">{(isHi ? row.shops?.name_hi : row.shops?.name_en) || row.shops?.name_en || '—'}</dd></div>
                  </dl>
                  <AccessAction t={t} row={row} busy={busyId === row.id} onClick={handleToggleAuthorization} />
                </article>
              ))}
            </div>
          </>
        )}      </section>
    </div>

    {showForm && (
      <div
        className="fixed inset-0 z-40 flex items-end justify-center bg-stone-950/40 p-0 sm:items-center sm:p-5"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget && !submitting) setShowForm(false);
        }}
      >
        <section
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-staff-title"
          aria-describedby="add-staff-description"
          className="max-h-[95vh] w-full overflow-y-auto rounded-t-2xl bg-white p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-xl sm:max-w-2xl sm:rounded-2xl sm:p-7"
        >
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-emerald-800">{t('admin:staff.accessSection')}</p>
              <h2 id="add-staff-title" className="mt-1 text-xl font-bold text-stone-950">{t('admin:staff.formTitle')}</h2>
              <p id="add-staff-description" className="mt-1 text-sm leading-6 text-stone-600">{t('admin:staff.credentialsNote')}</p>
            </div>
            <button type="button" aria-label={t('admin:staff.close')} onClick={() => setShowForm(false)} className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg text-xl text-stone-500 hover:bg-stone-100" disabled={submitting}>×</button>
          </div>
          <form onSubmit={handleProvision} className="mt-5 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="text-sm font-medium text-stone-700">{t('admin:staff.fullName')}<input autoFocus required value={form.fullName} onChange={(event) => setForm({ ...form, fullName: event.target.value })} className={fieldClass} /></label>
              <label className="text-sm font-medium text-stone-700">{t('admin:staff.email')}<input type="email" required value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} className={fieldClass} /></label>
              <label className="text-sm font-medium text-stone-700">{t('admin:staff.phone')} <span className="font-normal text-stone-500">({t('admin:staff.optional')})</span><input type="tel" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} className={fieldClass} /></label>
              <label className="text-sm font-medium text-stone-700">{t('admin:staff.password')}<input type="password" required minLength={8} autoComplete="new-password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} className={fieldClass} /><span className="mt-1 block text-xs font-normal text-stone-500">{t('admin:staff.passwordHint')}</span></label>
              <label className="text-sm font-medium text-stone-700">{t('admin:staff.shop')}<select required value={form.shopId} onChange={(event) => setForm({ ...form, shopId: event.target.value })} className={fieldClass}><option value="">{t('admin:staff.shopSelect')}</option>{shops.filter((shop) => shop.is_active).map((shop) => <option key={shop.id} value={shop.id}>{(isHi ? shop.name_hi : shop.name_en) || shop.name_en} ({shop.code})</option>)}</select></label>
              <label className="text-sm font-medium text-stone-700">{t('admin:staff.role')}<select value={form.staffRole} onChange={(event) => setForm({ ...form, staffRole: event.target.value })} className={fieldClass}><option value={ROLES.SHOPKEEPER}>{t('admin:staff.shopkeeper')}</option><option value={ROLES.KITCHEN_STAFF}>{t('admin:staff.kitchenStaff')}</option></select></label>
            </div>
            <div className="flex flex-col-reverse gap-3 border-t border-stone-100 pt-4 sm:flex-row sm:justify-end">
              <button type="button" disabled={submitting} onClick={() => setShowForm(false)} className="min-h-11 rounded-lg border border-stone-300 px-4 py-2 text-sm font-semibold text-stone-700">{t('admin:staff.cancel')}</button>
              <button type="submit" disabled={submitting || !form.shopId || shops.filter((shop) => shop.is_active).length === 0} className="min-h-11 rounded-lg bg-emerald-800 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-900 disabled:bg-stone-300">{submitting ? t('admin:staff.adding') : t('admin:staff.addMember')}</button>
            </div>
          </form>
        </section>
      </div>
    )}
  </div>;
}

function AccessBadge({ active, t }) {
  return (
    <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${active ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
      {active ? t('admin:staff.authorized') : t('admin:staff.revoked')}
    </span>
  );
}

function AccessAction({ row, busy, onClick, t }) {
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => onClick(row)}
      className={`min-h-11 rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50 ${row.is_authorized ? 'border-red-200 text-red-700 hover:bg-red-50' : 'border-emerald-200 text-emerald-800 hover:bg-emerald-50'}`}
    >
      {busy ? t('admin:staff.saving') : row.is_authorized ? t('admin:staff.revoke') : t('admin:staff.restore')}
    </button>
  );
}
