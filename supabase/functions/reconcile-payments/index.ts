import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { createServiceClient, HttpAuthError, requireAuthenticatedUser } from '../_shared/auth.ts';
import { sendQueuedTicketEmails } from '../_shared/ticketEmail.ts';
import {
  CASHFREE_API_VERSION,
  cashfreeAmountToPaise,
  getCashfreeBaseUrl
} from '../_shared/cashfree.mjs';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405);
  }

  try {
    const cronSecret = Deno.env.get('RECONCILE_CRON_SECRET');
    const providedCronSecret = req.headers.get('x-reconcile-secret');

    let adminClient;
    if (cronSecret && providedCronSecret === cronSecret) {
      adminClient = createServiceClient();
    } else {
      const ctx = await requireAuthenticatedUser(req);
      if (ctx.role !== 'SUPER_ADMIN') {
        return jsonResponse({ error: 'FORBIDDEN' }, 403);
      }
      adminClient = ctx.adminClient;
    }

    // 1. Release expired 15-minute checkout inventory reservations
    const { data: releasedCount } = await adminClient.rpc('release_expired_reservations');
    const { error: surplusExpiryError } = await adminClient.rpc('expire_surplus_offers');
    if (surplusExpiryError) console.warn('Surplus allocation expiry failed', { code: surplusExpiryError.code });

    const cfClientId = Deno.env.get('CASHFREE_APP_ID');
    const cfClientSecret = Deno.env.get('CASHFREE_SECRET_KEY');
    const cfMode = Deno.env.get('CASHFREE_ENV') || 'sandbox';

    let reconciledPayments = 0;

    // 2. Query stuck INITIATED / PENDING payments older than 5 minutes
    if (cfClientId && cfClientSecret) {
      const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
      const { data: stuckPayments } = await adminClient
        .from('payments')
        .select('*')
        .in('status', ['INITIATED', 'PENDING'])
        .lt('created_at', fiveMinAgo)
        .limit(25);

      for (const pay of stuckPayments || []) {
        const res = await fetch(
          `${getCashfreeBaseUrl(cfMode)}/orders/${pay.provider_order_id}/payments`,
          {
            headers: {
              'x-api-version': CASHFREE_API_VERSION,
              'x-client-id': cfClientId,
              'x-client-secret': cfClientSecret
            }
          }
        );

        const list = await res.json().catch(() => []);
        if (!res.ok || !Array.isArray(list) || list.length === 0) continue;

        const successTxn = list.find((p) => p.payment_status === 'SUCCESS');
        const pendingTxn = list.find((p) => p.payment_status === 'PENDING');
        const txn = successTxn || pendingTxn || list[0];
        const status = String(txn.payment_status || '').toUpperCase();
        const allTerminalFailures = list.every((entry) => ['FAILED', 'USER_DROPPED'].includes(String(entry.payment_status || '').toUpperCase()));
        const outcome = successTxn
          ? 'SUCCESS'
          : pendingTxn
            ? 'PENDING'
            : allTerminalFailures
              ? 'FAILED'
              : 'UNKNOWN';

        if (outcome !== 'UNKNOWN') {
          const cfPayId = txn.cf_payment_id ? String(txn.cf_payment_id) : '';
          const eventInput = {
            p_provider_order_id: pay.provider_order_id,
            p_provider_payment_id: cfPayId,
            p_event_key: `reconcile:${pay.provider_order_id}:${status}:${cfPayId}`,
            p_event_type: `RECONCILE_${status}`,
            p_raw_payload: txn
          };
          if (outcome === 'FAILED') {
            await adminClient.rpc('record_cashfree_payment_failure', eventInput);
          } else if (outcome === 'PENDING') {
            await adminClient.rpc('record_cashfree_payment_pending', eventInput);
          } else {
            await adminClient.rpc('process_payment_event', {
              ...eventInput,
              p_payment_outcome: outcome,
              p_amount_paise: cashfreeAmountToPaise(txn.payment_amount ?? pay.amount_paise / 100),
              p_currency: String(txn.payment_currency || 'INR')
            });
          }
          reconciledPayments += 1;
        }
      }
    }

    await sendQueuedTicketEmails(adminClient).catch(() => {
      console.warn('Pickup email queue processing failed');
    });

    return jsonResponse({
      ok: true,
      released_reservations: releasedCount ?? 0,
      reconciled_payments: reconciledPayments
    });
  } catch (err) {
    if (err instanceof HttpAuthError) {
      return jsonResponse({ error: err.code, message: err.message }, err.status);
    }
    return jsonResponse({ error: 'INTERNAL_ERROR', message: 'Unexpected server error.' }, 500);
  }
});
