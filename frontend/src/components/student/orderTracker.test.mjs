import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

let server;
let OrderTracker;
let StudentOrderTicket;
let i18n;

before(async () => {
  server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  ({ default: i18n } = await server.ssrLoadModule('/src/i18n/index.js'));
  ({ default: OrderTracker } = await server.ssrLoadModule('/src/components/student/OrderTracker.jsx'));
  ({ default: StudentOrderTicket } = await server.ssrLoadModule('/src/components/student/StudentOrderTicket.jsx'));
});
after(async () => { await server?.close(); });

const props = {
  token: '002',
  canteenName: 'Campus canteen',
  items: [{ id: 'chai', name: 'Chai', qty: 2, price: 4000 }],
  totalPaise: 3800,
  paid: true,
  qrValue: 'isolated-preview-only'
};

const render = (changes) => renderToStaticMarkup(createElement(OrderTracker, { ...props, ...changes }));

test('accepted and preparing tickets use the supplied deadline, including updates and elapsed time', () => {
  const renderAt = (status, seconds) => render({ status, readyAt: new Date(Date.now() + seconds * 1000).toISOString() });
  const confirmed = renderAt('confirmed', 600);
  assert.match(confirmed, /Order confirmed/);
  assert.match(confirmed, /10:00/);
  assert.match(renderAt('preparing', 900), /15:00/);
  const overdue = renderAt('preparing', -1);
  assert.match(overdue, /Soon/);
  assert.match(overdue, /Almost there/);
  assert.doesNotMatch(overdue, /Ready for pickup/);

  const invalid = render({ status: 'preparing', readyAt: 'unparseable' });
  assert.match(invalid, /Your food is being prepared/);
  assert.doesNotMatch(invalid, /role="timer"|NaN/);
});

test('ready shows one pickup token and collection hides QR while completing all stages', () => {
  const ready = render({ status: 'ready' });
  assert.match(ready, /aria-label="Pickup QR for token 002"/);
  assert.match(ready, /Ready for pickup/);
  assert.equal((ready.match(/>#002</g) || []).length, 1);
  assert.doesNotMatch(ready, /role="timer"|Estimate only/);
  const collected = render({ status: 'collected' });
  assert.match(collected, /Collected, enjoy your meal/);
  assert.equal((collected.match(/order-tracker__stage--reached/g) || []).length, 4);
  assert.doesNotMatch(collected, /<svg|role="timer"/);
});

test('totals use line totals and the authoritative order total', () => {
  const ticket = render({ status: 'ready' });
  assert.match(ticket, /Chai × 2/);
  assert.match(ticket, /₹40/);
  assert.match(ticket, /₹38/);
  assert.doesNotMatch(ticket, /₹80/);
});

test('loading hides order data, and the Hindi error includes a retry button', async () => {
  assert.doesNotMatch(render({ loading: true }), /002|<svg|Campus canteen/);
  await i18n.changeLanguage('hi');
  try {
    const error = render({ error: true, onRetry: () => {} });
    assert.match(error, /आपका ऑर्डर लोड नहीं हो सका/);
    assert.match(error, /<button type="button">/);
    assert.match(render({ status: 'ready' }), /टोकन 002 के लिए पिकअप क्यूआर/);
  } finally {
    await i18n.changeLanguage('en');
  }
});

test('pending acceptance is not a confirmed milestone and unpaid orders cannot display a QR', () => {
  const order = { id: 'preview', status: 'NEW', payment_status: 'PAID' };
  const renderOrder = (changes) => renderToStaticMarkup(createElement(StudentOrderTicket, { order: { ...order, ...changes } }));
  assert.doesNotMatch(renderOrder({}), /Order confirmed|aria-current="step"/);
  assert.match(renderOrder({ status: 'ACCEPTED' }), /Order confirmed/);
  assert.doesNotMatch(renderOrder({ payment_status: 'UNPAID' }), /order-tracker__pickup|aria-current="step"/);
});
