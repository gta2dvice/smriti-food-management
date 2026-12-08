import { HttpAuthError, requireAuthenticatedUser } from '../_shared/auth.ts';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { getTicketEmailSettings } from '../_shared/ticketEmail.ts';

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return jsonResponse({ status: 'INVALID_REQUEST' }, 405);
  try {
    const { adminClient, callerId, role } = await requireAuthenticatedUser(request);
    if (role !== 'STUDENT') return jsonResponse({ status: 'INELIGIBLE' }, 403);
    if (!getTicketEmailSettings()) return jsonResponse({ status: 'UNAVAILABLE' }, 503);
    const body = await request.json().catch(() => null);
    const orderId = body?.order_id;
    if (typeof orderId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(orderId)) {
      return jsonResponse({ status: 'INVALID_REQUEST' }, 400);
    }
    const { data, error } = await adminClient.rpc('request_pickup_ticket_email', {
      p_order_id: orderId, p_student_id: callerId, p_automatic: false
    });
    if (error) return jsonResponse({ status: 'UNAVAILABLE' }, 503);
    return jsonResponse({ status: data }, data === 'QUEUED' ? 202 : data === 'RATE_LIMITED' ? 429 : 409);
  } catch (error) {
    return jsonResponse({ status: 'UNAVAILABLE' }, error instanceof HttpAuthError ? error.status : 500);
  }
});
