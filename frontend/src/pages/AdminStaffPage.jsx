import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase.js';
import { ROLES } from '../lib/roles.js';

export default function AdminStaffPage() {
  const [shops, setShops] = useState([]);
  const [staffList, setStaffList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const [form, setForm] = useState({
    email: '',
    fullName: '',
    phone: '',
    password: '',
    shopId: '',
    staffRole: ROLES.SHOPKEEPER
  });

  const loadData = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    const [shopsRes, staffRes] = await Promise.all([
      supabase.from('shops').select('id, code, name_en, name_hi, is_active').order('name_en'),
      supabase
        .from('shop_staff')
        .select('id, user_id, shop_id, staff_role, is_authorized, users!shop_staff_user_id_fkey(email, full_name, role), shops(name_en)')
        .order('created_at', { ascending: false })
    ]);

    const loadedShops = shopsRes.data || [];
    setShops(loadedShops);
    setStaffList(staffRes.data || []);
    setForm((prev) => ({
      ...prev,
      shopId: prev.shopId || loadedShops[0]?.id || ''
    }));
    setLoading(false);
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleProvision(e) {
    e.preventDefault();
    if (!supabase) return;
    setFeedback(null);
    setSubmitting(true);

    const { data, error } = await supabase.functions.invoke('admin-manage-staff', {
      body: {
        action: 'provision_staff',
        email: form.email,
        full_name: form.fullName,
        phone: form.phone || undefined,
        password: form.password || undefined,
        shop_id: form.shopId,
        staff_role: form.staffRole,
        is_authorized: true
      }
    });

    setSubmitting(false);

    if (error || data?.error) {
      setFeedback({
        ok: false,
        text: data?.message || error?.message || 'Unable to provision staff.'
      });
      return;
    }

    setFeedback({ ok: true, text: 'Staff member provisioned and authorised.' });
    setForm((prev) => ({ ...prev, email: '', fullName: '', phone: '', password: '' }));
    await loadData();
  }

  async function handleToggleAuthorization(staffRow) {
    if (!supabase) return;
    setFeedback(null);

    const { data, error } = await supabase.functions.invoke('admin-manage-staff', {
      body: {
        action: 'update_authorization',
        staff_id: staffRow.id,
        is_authorized: !staffRow.is_authorized
      }
    });

    if (error || data?.error) {
      setFeedback({
        ok: false,
        text: data?.message || error?.message || 'Unable to update authorization.'
      });
      return;
    }

    await loadData();
  }

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-5">
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              Super Admin — Staff Authorization
            </h1>
            <p className="text-xs text-slate-600">
              Executed via admin-manage-staff Edge Function with server-side super_admin check.
            </p>
          </div>
          <Link
            to="/app"
            className="rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
          >
            Back to Account
          </Link>
        </div>

        <form
          onSubmit={handleProvision}
          className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
        >
          <h2 className="text-base font-semibold text-slate-900">
            Provision / Authorise Shopkeeper or Kitchen Staff
          </h2>

          {feedback && (
            <div
              className={`mt-3 rounded-lg border px-4 py-2.5 text-sm ${
                feedback.ok
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-red-200 bg-red-50 text-red-900'
              }`}
            >
              {feedback.text}
            </div>
          )}

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <input
              type="text"
              required
              placeholder="Full Name"
              value={form.fullName}
              onChange={(e) => setForm({ ...form, fullName: e.target.value })}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              type="email"
              required
              placeholder="Staff Email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              type="tel"
              placeholder="Phone (optional)"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              type="password"
              placeholder="Initial Password (min 8 chars for new user)"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <select
              value={form.shopId}
              required
              onChange={(e) => setForm({ ...form, shopId: e.target.value })}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              {shops.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name_en} ({s.code})
                </option>
              ))}
            </select>
            <select
              value={form.staffRole}
              onChange={(e) => setForm({ ...form, staffRole: e.target.value })}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value={ROLES.SHOPKEEPER}>Shopkeeper</option>
              <option value={ROLES.KITCHEN_STAFF}>Kitchen Staff</option>
            </select>
          </div>

          <button
            type="submit"
            disabled={submitting || !form.shopId}
            className="mt-4 min-h-11 rounded-lg bg-blue-700 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:bg-slate-300"
          >
            {submitting ? 'Saving...' : 'Provision & Authorise Staff'}
          </button>
        </form>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="text-base font-semibold text-slate-900">Assigned Shop Staff</h2>
          {loading ? (
            <p className="mt-3 text-sm text-slate-500">Loading staff assignments...</p>
          ) : staffList.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No staff assigned yet.</p>
          ) : (
            <div className="mt-3 divide-y divide-slate-200">
              {staffList.map((row) => (
                <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  <div>
                    <p className="font-semibold text-slate-900">
                      {row.users?.full_name || row.users?.email || row.user_id}
                    </p>
                    <p className="text-xs text-slate-600">
                      {row.users?.email} • {row.staff_role} • {row.shops?.name_en}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleToggleAuthorization(row)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                      row.is_authorized
                        ? 'border border-red-300 text-red-700 hover:bg-red-50'
                        : 'bg-emerald-700 text-white hover:bg-emerald-800'
                    }`}
                  >
                    {row.is_authorized ? 'Revoke Access' : 'Authorise'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
