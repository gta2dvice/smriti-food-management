import test from 'node:test';
import assert from 'node:assert/strict';
import { paymentResponseData } from './paymentRecoveryResponse.js';

test('an expired checkout response remains identifiable after a non-2xx Edge Function result', async () => {
  const error = {
    context: new Response(JSON.stringify({ error: 'CHECKOUT_EXPIRED', message: 'Checkout expired.' }), {
      status: 409,
      headers: { 'content-type': 'application/json' }
    })
  };
  assert.deepEqual(await paymentResponseData(null, error), { error: 'CHECKOUT_EXPIRED' });
});

test('unknown provider text is not passed into student recovery state', async () => {
  const error = { context: new Response(JSON.stringify({ error: 'PRIVATE_PROVIDER_ERROR', message: 'Sensitive details' }), { status: 502 }) };
  assert.equal(await paymentResponseData(null, error), null);
});
