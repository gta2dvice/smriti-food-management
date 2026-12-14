import test from "node:test";
import assert from "node:assert/strict";
import { buildSignedQrPayload, verifySignedQrPayload } from "./qr.mjs";
import {
  buildPickupTicketEmailMessage,
  DEFAULT_PICKUP_EMAIL_FROM,
  pngBase64FromDataUrl,
  resolveTicketEmailSettings,
} from "./ticketEmailConfig.mjs";

const baseEnv = {
  PICKUP_EMAIL_ENABLED: "true",
  PICKUP_EMAIL_TEST_MODE: "true",
  PICKUP_EMAIL_TEST_RECIPIENT: "test@example.com",
  PICKUP_EMAIL_RESEND_KEY: "test-resend-key",
  SUPABASE_URL: "https://shared-project.supabase.co",
  APP_PUBLIC_URL: "https://dev.smriti.example",
  QR_SIGNING_SECRET: "test-qr-signing-secret",
  PICKUP_EMAIL_DISPATCH_SECRET:
    "test-dispatch-secret-with-at-least-32-characters",
  PICKUP_EMAIL_TEST_ORDER_ID: "123e4567-e89b-42d3-a456-426614174000",
  PICKUP_EMAIL_TEST_STUDENT_ID: "123e4567-e89b-42d3-a456-426614174001",
};

test("pickup email delivery is off unless the server-side master switch is exactly true", () => {
  assert.equal(
    resolveTicketEmailSettings({ ...baseEnv, PICKUP_EMAIL_ENABLED: undefined }),
    null,
  );
  assert.equal(
    resolveTicketEmailSettings({ ...baseEnv, PICKUP_EMAIL_ENABLED: "false" }),
    null,
  );
});

test("the shared hosted Supabase project is accepted without a separate-project allowlist", () => {
  assert.equal(
    resolveTicketEmailSettings(baseEnv).testRecipient,
    "test@example.com",
  );
});

test("pickup email delivery requires one valid allowlisted order and student", () => {
  assert.equal(
    resolveTicketEmailSettings({ ...baseEnv, PICKUP_EMAIL_TEST_ORDER_ID: "" }),
    null,
  );
  assert.equal(
    resolveTicketEmailSettings({
      ...baseEnv,
      PICKUP_EMAIL_TEST_STUDENT_ID: "not-a-uuid",
    }),
    null,
  );
  const settings = resolveTicketEmailSettings(baseEnv);
  assert.equal(settings.testOrderId, baseEnv.PICKUP_EMAIL_TEST_ORDER_ID);
  assert.equal(settings.testStudentId, baseEnv.PICKUP_EMAIL_TEST_STUDENT_ID);
});

test("normal delivery does not require a fixed test recipient or allowlist", () => {
  const settings = resolveTicketEmailSettings({
    ...baseEnv,
    PICKUP_EMAIL_TEST_MODE: "false",
    PICKUP_EMAIL_FROM: "Smriti <tickets@mail.campusprint.example>",
    PICKUP_EMAIL_TEST_RECIPIENT: "",
    PICKUP_EMAIL_TEST_ORDER_ID: "",
    PICKUP_EMAIL_TEST_STUDENT_ID: "",
  });
  assert.equal(settings.testMode, false);
  assert.equal(settings.testRecipient, "");
  assert.equal(settings.testOrderId, "");
  assert.equal(settings.testStudentId, "");
});

test("normal delivery fails closed without an explicitly configured sender", () => {
  assert.equal(
    resolveTicketEmailSettings({
      ...baseEnv,
      PICKUP_EMAIL_TEST_MODE: "false",
      PICKUP_EMAIL_FROM: "",
    }),
    null,
  );
});

test("valid test settings use the Resend testing sender by default", () => {
  const settings = resolveTicketEmailSettings(baseEnv);
  assert.equal(settings.sender, DEFAULT_PICKUP_EMAIL_FROM);
  assert.equal(settings.testRecipient, "test@example.com");
  assert.equal(settings.origin, "https://dev.smriti.example");
  assert.equal(settings.qrSigningSecret, "test-qr-signing-secret");
});

test("a configured verified-domain sender is accepted without moving its key client-side", () => {
  const settings = resolveTicketEmailSettings({
    ...baseEnv,
    PICKUP_EMAIL_FROM: "Smriti <tickets@mail.campusprint.example>",
  });
  assert.equal(settings.sender, "Smriti <tickets@mail.campusprint.example>");
});

test("local app URL is accepted only for loopback hosts", () => {
  const settings = resolveTicketEmailSettings({
    ...baseEnv,
    APP_PUBLIC_URL: "http://localhost:5173",
  });
  assert.equal(settings.origin, "http://localhost:5173");
  assert.equal(
    resolveTicketEmailSettings({
      ...baseEnv,
      APP_PUBLIC_URL: "http://example.com",
    }),
    null,
  );
});

test("test mode requires its fixed recipient and order/student allowlist", () => {
  assert.equal(
    resolveTicketEmailSettings({ ...baseEnv, PICKUP_EMAIL_TEST_RECIPIENT: "" }),
    null,
  );
  assert.equal(
    resolveTicketEmailSettings({ ...baseEnv, PICKUP_EMAIL_TEST_ORDER_ID: "" }),
    null,
  );
  assert.equal(
    resolveTicketEmailSettings({
      ...baseEnv,
      PICKUP_EMAIL_TEST_STUDENT_ID: "",
    }),
    null,
  );
});

test("delivery remains disabled without the QR signing secret", () => {
  assert.equal(
    resolveTicketEmailSettings({ ...baseEnv, QR_SIGNING_SECRET: "" }),
    null,
  );
});

test("delivery remains disabled unless the scheduled dispatcher has a strong server secret", () => {
  assert.equal(
    resolveTicketEmailSettings({
      ...baseEnv,
      PICKUP_EMAIL_DISPATCH_SECRET: "",
    }),
    null,
  );
  assert.equal(
    resolveTicketEmailSettings({
      ...baseEnv,
      PICKUP_EMAIL_DISPATCH_SECRET: "too-short",
    }),
    null,
  );
});

test("pickup QR renderer output must be an actual PNG data URL", () => {
  const pngSignatureBase64 = "iVBORw0KGgo=";
  assert.equal(
    pngBase64FromDataUrl(`data:image/png;base64,${pngSignatureBase64}`),
    pngSignatureBase64,
  );
  assert.throws(() =>
    pngBase64FromDataUrl("data:image/svg+xml;base64,PHN2Zz4=")
  );
  assert.throws(() => pngBase64FromDataUrl("data:image/png;base64,PHN2Zz4="));
});

test("email and website derive the same one-time credential and expiry from the active token", async () => {
  const orderId = "9d86d946-55f6-4b08-949d-39a69c00204c";
  const tokenId = "a42292a9-332c-46cf-a723-8d36fb4d256c";
  const nonce = "dev-test-nonce";
  const expiresAtMs = Date.now() + 60_000;
  const secret = "dev-only-signing-secret";
  const websitePayload = await buildSignedQrPayload({
    tokenId,
    orderId,
    nonce,
    expiresAtMs,
    secret,
  });
  const emailPayload = await buildSignedQrPayload({
    tokenId,
    orderId,
    nonce,
    expiresAtMs,
    secret,
  });

  assert.equal(emailPayload, websitePayload);
  assert.deepEqual(
    await verifySignedQrPayload({
      rawQr: emailPayload,
      nonce,
      expectedOrderId: orderId,
      secret,
    }),
    { ok: true, tokenId, orderId },
  );
});

test("ticket email embeds a QR PNG and keeps the signed credential out of visible content", () => {
  const settings = resolveTicketEmailSettings(baseEnv);
  const credential = "smriti:v1.token.order.expiry.signature";
  const qrPngBase64 = "iVBORw0KGgoAAAANSUhEUg==";
  const message = buildPickupTicketEmailMessage(
    settings,
    {
      orderId: "order-123",
      orderNumber: "ORD-20261212-0027",
      studentName: "Divye Kartike",
      recipient: "student@example.edu",
      customerTokenNumber: 27,
      canteenName: "Main Campus Canteen",
      items: [{ name: "Chole Bhature", quantity: 2, lineTotalPaise: 24000 }],
      totalPaidPaise: 24000,
      qrExpiresAt: "2026-12-12T12:00:00.000Z",
      qrPngBase64,
    },
  );

  assert.deepEqual(message.to, ["test@example.com"]);
  assert.equal(message.from, DEFAULT_PICKUP_EMAIL_FROM);
  assert.ok(!message.text.includes(credential));
  assert.ok(!message.html.includes(credential));
  assert.match(message.text, /pickup_order_id=order-123/);
  assert.match(message.html, /src="cid:smriti-pickup-qr"/);
  assert.match(message.html, /Track My Order/);
  assert.match(message.html, /#027/);
  assert.match(message.html, /Divye Kartike/);
  assert.match(message.html, /ORD-20261212-0027/);
  assert.match(message.html, /Main Campus Canteen/);
  assert.match(message.html, /Chole Bhature/);
  assert.match(message.html, /Total paid/);
  assert.match(message.html, /QR expires/);
  assert.deepEqual(message.attachments, [
    {
      filename: "smriti-pickup-qr.png",
      content: qrPngBase64,
      content_id: "smriti-pickup-qr",
      content_type: "image/png",
    },
    {
      filename: "smriti-pickup-qr-download.png",
      content: qrPngBase64,
      content_type: "image/png",
    },
  ]);
});

test("normal messages use only the verified recipient supplied by the queue claim", () => {
  const settings = resolveTicketEmailSettings({
    ...baseEnv,
    PICKUP_EMAIL_TEST_MODE: "false",
    PICKUP_EMAIL_FROM: "Smriti <tickets@mail.campusprint.example>",
  });
  const message = buildPickupTicketEmailMessage(settings, {
    orderId: "order-123",
    orderNumber: "ORD-20261212-0027",
    studentName: "Student",
    recipient: "owner@example.edu",
    customerTokenNumber: 27,
    canteenName: "Main Campus Canteen",
    items: [{ name: "Water", quantity: 1, lineTotalPaise: 2000 }],
    totalPaidPaise: 2000,
    qrExpiresAt: "2026-12-12T12:00:00.000Z",
    qrPngBase64: "iVBORw0KGgoAAAANSUhEUg==",
  });
  assert.deepEqual(message.to, ["owner@example.edu"]);
  assert.throws(() =>
    buildPickupTicketEmailMessage(settings, {
      orderId: "order-123",
      customerTokenNumber: 27,
      recipient: "attacker@example.com\r\nBcc: victim@example.com",
      canteenName: "Canteen",
      items: [{ name: "Water", quantity: 1, lineTotalPaise: 2000 }],
      totalPaidPaise: 2000,
      qrExpiresAt: "2026-12-12T12:00:00.000Z",
      qrPngBase64: "iVBORw0KGgoAAAANSUhEUg==",
    })
  );
});
