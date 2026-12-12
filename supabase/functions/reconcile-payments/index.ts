import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { createServiceClient, HttpAuthError, requireAuthenticatedUser } from '../_shared/auth.ts';
import { sendQueuedTicketEmails } from '../_shared/ticketEmail.ts';
import { CASHFREE_API_VERSION, cashfreeAmountToPaise, getCashfreeBaseUrl, validateCashfreePayment } from '../_shared/cashfree.mjs';
import {
  isCashfreeOrderRetryable,
  isCashfreeOrderTerminalEvidence,
  terminateExpiredCashfreeOrder
} from '../_shared/cashfreeRecovery.mjs';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405);

  try {
    const cronSecret = Deno.env.get('RECONCILE_CRON_SECRET');
    const providedCronSecret = req.headers.get('x-reconcile-secret');
    let adminClient: any;
    if (cronSecret && providedCronSecret === cronSecret) {
      adminClient = createServiceClient();
    } else {
      const ctx = await requireAuthenticatedUser(req);
      if (ctx.role !== 'SUPER_ADMIN') return jsonResponse({ error: 'FORBIDDEN' }, 403);
      adminClient = ctx.adminClient;
    }

    const cfClientId = Deno.env.get('CASHFREE_APP_ID');
    const cfClientSecret = Deno.env.get('CASHFREE_SECRET_KEY');
    const cfMode = Deno.env.get('CASHFREE_ENV') || 'sandbox';
    const counters = { reconciled: 0, refunds: 0, duplicates: 0, failed: 0, unresolved: 0, finalized: 0 };

    // Query state rows only; reservations are never released until the provider
    // order and every payment attempt have been checked below.
    const { data: stuckPayments, error: queryError } = await adminClient.from('payments')
      .select('id, order_id, provider_order_id, amount_paise, currency, status, created_at')
      .in('status', ['INITIATED', 'PENDING', 'FAILED'])
      .order('created_at', { ascending: true })
      .limit(100);
    if (queryError) return jsonResponse({ error: 'RECONCILIATION_QUERY_FAILED' }, 500);

    if (cfClientId && cfClientSecret) {
      for (const payment of stuckPayments || []) {
        const { data: order, error: orderError } = await adminClient.from('orders')
          .select('id, student_id, order_number, status, payment_status, total_paise, checkout_expires_at')
          .eq('id', payment.order_id).maybeSingle();
        if (orderError) { counters.failed += 1; continue; }
        if (!order || order.status !== 'PENDING_PAYMENT') continue;

        const evidence = await terminateExpiredCashfreeOrder({
          baseUrl: getCashfreeBaseUrl(cfMode), providerOrderId: payment.provider_order_id,
          amountPaise: payment.amount_paise, currency: payment.currency,
          clientId: cfClientId, clientSecret: cfClientSecret,
          checkoutExpiresAt: order.checkout_expires_at
        });
        if (!evidence.ok) { counters.unresolved += 1; continue; }
        if (evidence.attemptState === 'UNKNOWN') { counters.unresolved += 1; continue; }

        let operation: any = null;
        let operationError: any = null;
        if (evidence.attemptState === 'SUCCESS') {
          const txn = evidence.payments.find((entry: any) => String(entry?.payment_status || '').toUpperCase() === 'SUCCESS');
          const verified = validateCashfreePayment({
            payment: txn, expectedProviderOrderId: payment.provider_order_id,
            providerOrderId: evidence.order.order_id
          });
          if (!verified.ok) { counters.unresolved += 1; continue; }
          ({ data: operation, error: operationError } = await adminClient.rpc('process_payment_event', {
            p_provider_order_id: verified.providerOrderId,
            p_provider_payment_id: verified.paymentId,
            p_event_key: `reconcile:${verified.providerOrderId}:SUCCESS:${verified.paymentId}`,
            p_event_type: 'RECONCILE_SUCCESS',
            p_payment_outcome: 'SUCCESS',
            p_amount_paise: verified.amountPaise,
            p_currency: verified.currency,
            p_raw_payload: { order: evidence.order, payment: txn }
          }));
        } else if (evidence.attemptState === 'PENDING') {
          const txn = evidence.payments.find((entry: any) => String(entry?.payment_status || '').toUpperCase() === 'PENDING');
          const verified = validateCashfreePayment({
            payment: txn, expectedProviderOrderId: payment.provider_order_id,
            providerOrderId: evidence.order.order_id
          });
          if (!verified.ok) { counters.unresolved += 1; continue; }
          ({ data: operation, error: operationError } = await adminClient.rpc('record_cashfree_payment_pending', {
            p_provider_order_id: verified.providerOrderId,
            p_provider_payment_id: verified.paymentId,
            p_event_key: `reconcile:${verified.providerOrderId}:PENDING:${verified.paymentId}`,
            p_event_type: 'RECONCILE_PENDING',
            p_raw_payload: { order: evidence.order, payment: txn }
          }));
        } else if (evidence.attemptState === 'FAILED') {
          const txn = [...evidence.payments].reverse().find((entry: any) => ['FAILED', 'USER_DROPPED'].includes(String(entry?.payment_status || '').toUpperCase()));
          const verified = validateCashfreePayment({
            payment: txn, expectedProviderOrderId: payment.provider_order_id,
            providerOrderId: evidence.order.order_id
          });
          if (!verified.ok) { counters.unresolved += 1; continue; }
          ({ data: operation, error: operationError } = await adminClient.rpc('record_cashfree_payment_failure', {
            p_provider_order_id: verified.providerOrderId,
            p_provider_payment_id: verified.paymentId,
            p_event_key: `reconcile:${verified.providerOrderId}:${String(txn.payment_status).toUpperCase()}:${verified.paymentId}`,
            p_event_type: `RECONCILE_${String(txn.payment_status).toUpperCase()}`,
            p_raw_payload: { order: evidence.order, payment: txn }
          }));
        }

        if (operationError || (operation === null && evidence.attemptState !== 'NO_ATTEMPTS')) {
          counters.failed += 1;
          continue;
        }
        if (operation?.rejected) { counters.failed += 1; continue; }
        if (operation?.duplicate) counters.duplicates += 1;
        else if (operation) counters.reconciled += 1;

        if (isCashfreeOrderTerminalEvidence(evidence.order, evidence.attemptState)) {
          const { data: finalized, error: finalizeError } = await adminClient.rpc('finalize_expired_cashfree_checkout', {
            p_order_id: order.id,
            p_provider_order_id: payment.provider_order_id,
            p_provider_order_status: evidence.order.order_status,
            p_provider_attempts: evidence.payments,
            p_evidence: { order_status: evidence.order.order_status, attempts: evidence.payments }
          });
          if (finalizeError) counters.failed += 1;
          else if (finalized?.finalized && !finalized?.duplicate) counters.finalized += 1;
          else if (!finalized?.finalized) counters.unresolved += 1;
        } else if (isCashfreeOrderRetryable(evidence.order, evidence.attemptState) && evidence.terminationRequested) {
          counters.unresolved += 1;
        }
      }

      // Recover provider refund states after a worker timeout. This path is
      // read-only against Cashfree; a new refund is never initiated here.
      const refundCutoff = new Date(Date.now() - 2 * 60 * 1000).toISOString();
      const { data: staleRefunds, error: refundQueryError } = await adminClient.from('refunds')
        .select('id, amount_paise, status, processing_started_at, payments(provider_order_id)')
        .eq('status', 'PROCESSING').lt('processing_started_at', refundCutoff).limit(25);
      if (refundQueryError) counters.failed += 1;
      for (const refund of staleRefunds || []) {
        const providerOrderId = refund.payments?.provider_order_id;
        const { data: attempt, error: attemptError } = await adminClient.from('refund_provider_attempts')
          .select('idempotency_key').eq('refund_id', refund.id)
          .order('attempt_number', { ascending: false }).limit(1).maybeSingle();
        if (attemptError || !providerOrderId || !attempt?.idempotency_key) {
          counters.unresolved += 1;
          continue;
        }
        const refundUrl = `${getCashfreeBaseUrl(cfMode)}/orders/${encodeURIComponent(providerOrderId)}/refunds/${encodeURIComponent(attempt.idempotency_key)}`;
        const refundResponse = await fetch(refundUrl, {
          headers: {
            'x-api-version': CASHFREE_API_VERSION,
            'x-client-id': cfClientId,
            'x-client-secret': cfClientSecret
          }
        }).catch(() => null);
        if (!refundResponse || !refundResponse.ok) {
          counters.unresolved += 1;
          continue;
        }
        const providerRefund = await refundResponse.json().catch(() => null);
        const providerRefundId = String(providerRefund?.cf_refund_id ?? '').trim();
        const providerRefundKey = String(providerRefund?.refund_id ?? '').trim();
        if (!providerRefund || !providerRefundId || providerRefundKey !== attempt.idempotency_key ||
            cashfreeAmountToPaise(providerRefund.refund_amount) !== refund.amount_paise) {
          counters.unresolved += 1;
          continue;
        }
        const providerStatus = String(providerRefund.refund_status || '').toUpperCase();
        const refundStatus = providerStatus === 'SUCCESS'
          ? 'SUCCESS'
          : ['FAILED', 'CANCELLED', 'REJECTED'].includes(providerStatus) ? 'FAILED' : 'PROCESSING';
        const { data: result, error: processRefundError } = await adminClient.rpc('process_refund_event', {
          p_refund_idempotency_key: attempt.idempotency_key,
          p_provider_refund_id: providerRefundId,
          p_refund_status: refundStatus,
          p_raw_payload: providerRefund
        });
        if (processRefundError || !result) counters.failed += 1;
        else counters.refunds += 1;
      }
    }

    // These maintenance functions run only after payment reconciliation. The
    // reservation RPC now ignores PENDING_PAYMENT rows even when their hold time elapsed.
    const { data: releasedCount, error: releaseError } = await adminClient.rpc('release_expired_reservations');
    const { error: surplusExpiryError } = await adminClient.rpc('expire_surplus_offers');
    if (releaseError || surplusExpiryError) counters.failed += 1;

    await sendQueuedTicketEmails(adminClient).catch(() => {
      console.warn('Pickup email queue processing failed');
    });

    return jsonResponse({
      ok: counters.failed === 0,
      reconciled_payments: counters.reconciled,
      reconciled_refunds: counters.refunds,
      duplicate_events: counters.duplicates,
      unresolved_payments: counters.unresolved,
      finalized_checkouts: counters.finalized,
      failed_operations: counters.failed,
      released_reservations: releaseError ? null : (releasedCount ?? 0),
      provider_configured: Boolean(cfClientId && cfClientSecret)
    }, counters.failed === 0 ? 200 : 207);
  } catch (err) {
    if (err instanceof HttpAuthError) return jsonResponse({ error: err.code, message: err.message }, err.status);
    return jsonResponse({ error: 'INTERNAL_ERROR', message: 'Unexpected server error.' }, 500);
  }
});
