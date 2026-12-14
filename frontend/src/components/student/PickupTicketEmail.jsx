import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase } from '../../lib/supabase.js';

export default function PickupTicketEmail({ orderId, shopId }) {
  const { t } = useTranslation('student');
  const [enabled, setEnabled] = useState(false);
  const [status, setStatus] = useState('NONE');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    async function refresh() {
      const [{ data: shop }, { data: delivery, error }] = await Promise.all([
        supabase.from('shops').select('pickup_email_enabled').eq('id', shopId).maybeSingle(),
        supabase.from('pickup_ticket_emails').select('status').eq('order_id', orderId)
          .order('created_at', { ascending: false }).limit(1).maybeSingle()
      ]);
      if (!active) return;
      setEnabled(shop?.pickup_email_enabled === true);
      setStatus(error ? 'UNAVAILABLE' : delivery?.status || 'NONE');
    }
    refresh();
    const timer = window.setInterval(refresh, 30_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [orderId, shopId]);

  async function resend() {
    setBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke('pickup-ticket-email', {
        body: { order_id: orderId, resend: true }
      });
      const result = error ? await error.context?.json?.() : data;
      setStatus(result?.status || 'UNAVAILABLE');
    } catch {
      setStatus('UNAVAILABLE');
    } finally {
      setBusy(false);
    }
  }

  if (!enabled) return null;

  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
      <p role="status" className="text-sm text-stone-700">{t([`ticketEmail.status.${status}`, 'ticketEmail.status.UNAVAILABLE'])}</p>
      <button type="button" onClick={resend} disabled={busy || ['QUEUED', 'SENDING'].includes(status)}
        className="min-h-11 rounded-lg border border-stone-300 px-3 text-sm font-semibold text-emerald-900 disabled:opacity-60">
        {t('ticketEmail.resend')}
      </button>
    </div>
  );
}
