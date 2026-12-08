import { createServiceClient } from './auth.ts';

export function getTicketEmailSettings() {
  const apiKey = Deno.env.get('PICKUP_EMAIL_RESEND_KEY');
  const sender = Deno.env.get('PICKUP_EMAIL_FROM');
  const appUrl = Deno.env.get('APP_PUBLIC_URL');
  if (!apiKey || !sender || !appUrl) return null;
  try {
    const url = new URL(appUrl);
    return url.protocol === 'https:' && !url.username && !url.password
      ? { apiKey, sender, origin: url.origin }
      : null;
  } catch {
    return null;
  }
}

type TicketEmailClaim = { id: string; order_id: string; recipient: string; attempt: number };

export async function sendQueuedTicketEmails(client: ReturnType<typeof createServiceClient>) {
  const settings = getTicketEmailSettings();
  if (!settings) return;
  const { data, error } = await client.rpc('claim_pickup_ticket_emails');
  if (error) throw error;

  await Promise.all((data as TicketEmailClaim[]).map(async (job) => {
    // The URL carries an order identifier only. The student must still sign in
    // and use the existing owner-authorized QR issuance endpoint.
    const link = new URL('/student/orders', settings.origin);
    link.searchParams.set('pickup_order_id', job.order_id);
    let status = 'SENDING';
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${settings.apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `smriti-pickup-ticket/${job.id}`
        },
        body: JSON.stringify({
          from: settings.sender,
          to: [job.recipient],
          subject: 'Smriti pickup ticket · स्मृति पिकअप टिकट',
          text: `Sign in to My Orders to open your pickup QR.\nपिकअप QR खोलने के लिए मेरे ऑर्डर में साइन इन करें।\n\n${link.href}`
        }),
        signal: AbortSignal.timeout(8_000)
      });
      if (response.ok) status = 'SENT';
      else if (response.status < 500 && ![408, 409, 429].includes(response.status)) status = 'FAILED';
      await response.body?.cancel();
    } catch {
      // The worker retries an uncertain send with the same provider key.
    }
    if (status !== 'SENDING') {
      const { error: updateError } = await client.from('pickup_ticket_emails')
        .update({ status, updated_at: new Date().toISOString() })
        .eq('id', job.id).eq('status', 'SENDING').eq('attempts', job.attempt);
      if (updateError) throw updateError;
    }
  }));
}
