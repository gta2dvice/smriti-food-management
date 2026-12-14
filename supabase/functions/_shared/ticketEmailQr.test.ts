import { strict as assert } from "node:assert";
import QRCode from "npm:qrcode@1.5.4";
import { buildSignedQrPayload, verifySignedQrPayload } from "./qr.mjs";
import {
  buildPickupTicketEmailMessage,
  pngBase64FromDataUrl,
  resolveTicketEmailSettings,
} from "./ticketEmailConfig.mjs";

Deno.test("email contains a real PNG encoding the website pickup credential", async () => {
  const orderId = "9d86d946-55f6-4b08-949d-39a69c00204c";
  const tokenId = "a42292a9-332c-46cf-a723-8d36fb4d256c";
  const nonce = "test-only-qr-nonce";
  const expiresAtMs = Date.now() + 5 * 60_000;
  const qrSigningSecret = "test-only-signing-secret";
  const websiteCredential = await buildSignedQrPayload({
    tokenId,
    orderId,
    nonce,
    expiresAtMs,
    secret: qrSigningSecret,
  });

  const pngDataUrl = await QRCode.toDataURL(websiteCredential, {
    type: "image/png",
    errorCorrectionLevel: "M",
    width: 320,
    margin: 4,
    color: { dark: "#000000", light: "#ffffff" },
  });
  const pngBase64 = pngBase64FromDataUrl(pngDataUrl);
  const pngBytes = Uint8Array.from(
    atob(pngBase64),
    (char) => char.charCodeAt(0),
  );
  assert(
    pngBytes.length > 1_000,
    "expected an encoded QR PNG, not a header-only stub",
  );

  const settings = resolveTicketEmailSettings({
    PICKUP_EMAIL_ENABLED: "true",
    PICKUP_EMAIL_TEST_MODE: "true",
    PICKUP_EMAIL_TEST_RECIPIENT: "test@example.com",
    PICKUP_EMAIL_RESEND_KEY: "test-only-key",
    PICKUP_EMAIL_DISPATCH_SECRET:
      "test-dispatch-secret-with-at-least-32-characters",
    APP_PUBLIC_URL: "http://localhost:5173",
    QR_SIGNING_SECRET: qrSigningSecret,
    PICKUP_EMAIL_TEST_ORDER_ID: orderId,
    PICKUP_EMAIL_TEST_STUDENT_ID: "123e4567-e89b-42d3-a456-426614174001",
  });
  assert(settings);

  const message = buildPickupTicketEmailMessage(settings, {
    orderId,
    orderNumber: "ORD-20261212-0027",
    studentName: "Test Student",
    customerTokenNumber: 27,
    canteenName: "Main Campus Canteen",
    items: [{ name: "Chole Bhature", quantity: 1, lineTotalPaise: 12000 }],
    totalPaidPaise: 12000,
    qrExpiresAt: new Date(expiresAtMs).toISOString(),
    qrPngBase64: pngBase64,
  });

  assert.match(message.html, /src="cid:smriti-pickup-qr"/);
  assert.equal(message.attachments[0].content_id, "smriti-pickup-qr");
  assert.equal(message.attachments[0].content_type, "image/png");
  assert.equal(message.attachments[0].content, pngBase64);
  assert(!message.text.includes(websiteCredential));
  assert(!message.html.includes(websiteCredential));

  // The email image was rendered from the exact credential the website uses,
  // including the active token row's id, nonce, signing secret and expiry.
  assert.deepEqual(
    await verifySignedQrPayload({
      rawQr: websiteCredential,
      nonce,
      expectedOrderId: orderId,
      secret: qrSigningSecret,
    }),
    { ok: true, tokenId, orderId },
  );
});
