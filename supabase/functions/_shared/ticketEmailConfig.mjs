export const DEFAULT_PICKUP_EMAIL_FROM = "Smriti <onboarding@resend.dev>";

const LOCAL_SUPABASE_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "kong",
  "host.docker.internal",
]);
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function getSafeAppOrigin(rawUrl) {
  try {
    const url = new URL(rawUrl);
    const localHost = LOCAL_SUPABASE_HOSTS.has(url.hostname.toLowerCase());
    const safeProtocol = url.protocol === "https:" ||
      (localHost && url.protocol === "http:");
    return safeProtocol && !url.username && !url.password ? url.origin : null;
  } catch {
    return null;
  }
}

function validEmailAddress(value) {
  return typeof value === "string" && value === value.trim() &&
    !/[\r\n\0]/.test(value) &&
    /^[^\s@<>]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(value);
}

function validSender(value) {
  if (!value || /[\r\n\0]/.test(value)) return false;
  const match = value.match(/^(?:[^<>]*<([^<>]+)>|([^<>]+))$/);
  const email = (match?.[1] || match?.[2] || "").trim();
  return validEmailAddress(email);
}

/**
 * Fail closed unless the server-side master switch is enabled. Test delivery is
 * a separate mode; it may redirect only the configured test order/account to a
 * dedicated test inbox. Frontend flags and request origins are ignored.
 */
export function resolveTicketEmailSettings(env) {
  if (env.PICKUP_EMAIL_ENABLED !== "true") return null;

  const apiKey = (env.PICKUP_EMAIL_RESEND_KEY || "").trim();
  const testMode = env.PICKUP_EMAIL_TEST_MODE === "true";
  const testRecipient = (env.PICKUP_EMAIL_TEST_RECIPIENT || "").trim();
  const configuredSender = (env.PICKUP_EMAIL_FROM || "").trim();
  const sender = configuredSender ||
    (testMode ? DEFAULT_PICKUP_EMAIL_FROM : "");
  const origin = getSafeAppOrigin(env.APP_PUBLIC_URL || "");
  const qrSigningSecret = env.QR_SIGNING_SECRET || "";
  const dispatchSecret = (env.PICKUP_EMAIL_DISPATCH_SECRET || "").trim();
  const testOrderId = (env.PICKUP_EMAIL_TEST_ORDER_ID || "").trim();
  const testStudentId = (env.PICKUP_EMAIL_TEST_STUDENT_ID || "").trim();

  if (
    !apiKey || !validSender(sender) || !origin || !qrSigningSecret ||
    dispatchSecret.length < 32 ||
    (testMode && (!validEmailAddress(testRecipient) ||
      !UUID_PATTERN.test(testOrderId) || !UUID_PATTERN.test(testStudentId)))
  ) {
    return null;
  }

  return {
    apiKey,
    sender,
    testMode,
    testRecipient,
    origin,
    qrSigningSecret,
    testOrderId,
    testStudentId,
  };
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>\"']/g, (char) =>
    ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[char]);
}

export function pngBase64FromDataUrl(dataUrl) {
  const match = String(dataUrl || "").match(
    /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/,
  );
  if (!match) throw new Error("Pickup QR renderer did not return a PNG.");
  const bytes = Uint8Array.from(atob(match[1]), (char) => char.charCodeAt(0));
  const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (!pngSignature.every((byte, index) => bytes[index] === byte)) {
    throw new Error("Pickup QR renderer returned an invalid PNG.");
  }
  return match[1];
}

function formatRupees(paise) {
  const value = Number(paise);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error("Invalid ticket amount.");
  }
  return `₹${(value / 100).toFixed(2)}`;
}

function formatPickupToken(tokenNumber) {
  const token = Number(tokenNumber);
  if (!Number.isSafeInteger(token) || token < 1) {
    throw new Error("Pickup token is unavailable.");
  }
  return `#${String(token).padStart(3, "0")}`;
}

function formatQrExpiry(expiresAt) {
  const date = new Date(expiresAt);
  if (!Number.isFinite(date.getTime())) throw new Error("Invalid QR expiry.");
  return `${
    new Intl.DateTimeFormat("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Kolkata",
    }).format(date)
  } IST`;
}

export function buildPickupTicketEmailMessage(settings, ticket) {
  pngBase64FromDataUrl(`data:image/png;base64,${ticket.qrPngBase64 || ""}`);
  const recipient = settings.testMode
    ? settings.testRecipient
    : ticket.recipient;
  if (!validEmailAddress(recipient)) {
    throw new Error("Pickup ticket recipient is not a verified email address.");
  }
  if (!String(ticket.studentName || "").trim()) {
    throw new Error("Student name is unavailable.");
  }
  if (!String(ticket.orderNumber || "").trim()) {
    throw new Error("Order number is unavailable.");
  }
  if (!String(ticket.canteenName || "").trim()) {
    throw new Error("Canteen name is unavailable.");
  }

  const link = new URL("/student/orders", settings.origin);
  link.searchParams.set("pickup_order_id", ticket.orderId);
  const trackUrl = escapeHtml(link.href);
  const studentName = escapeHtml(ticket.studentName);
  const orderNumber = escapeHtml(ticket.orderNumber);
  const pickupToken = escapeHtml(formatPickupToken(ticket.customerTokenNumber));
  const canteenName = escapeHtml(ticket.canteenName);
  const expiry = escapeHtml(formatQrExpiry(ticket.qrExpiresAt));
  const totalPaid = escapeHtml(formatRupees(ticket.totalPaidPaise));
  const items = Array.isArray(ticket.items) ? ticket.items : [];
  const itemRows = items.map((item) => {
    const quantity = Number(item.quantity);
    if (!Number.isInteger(quantity) || quantity < 1) {
      throw new Error("Invalid item quantity.");
    }
    const name = String(item.name || "").trim();
    if (!name) throw new Error("Pickup ticket item name is unavailable.");
    return {
      name,
      htmlName: escapeHtml(name),
      quantity,
      lineTotal: escapeHtml(formatRupees(item.lineTotalPaise)),
    };
  });
  if (!itemRows.length) throw new Error("Pickup ticket has no order items.");

  const htmlItems = itemRows.map((item) =>
    `<tr><td style="padding:8px 0;color:#292524">${item.quantity} × ${item.htmlName}</td><td style="padding:8px 0;text-align:right;font-weight:600;color:#292524">${item.lineTotal}</td></tr>`
  ).join("");
  const textItems = itemRows.map((item) =>
    `${item.quantity} × ${item.name} — ${item.lineTotal}`
  ).join("\n");
  const html = `
    <div style="margin:0 auto;padding:24px 16px;max-width:560px;font-family:Arial,Helvetica,sans-serif;color:#292524;background:#ffffff">
      <div style="border-bottom:1px solid #e7e5e4;padding-bottom:16px">
        <div style="font-size:26px;font-weight:800;letter-spacing:-1px;color:#064e3b">smriti<span style="color:#10b981">.</span></div>
        <div style="margin-top:4px;font-size:14px;color:#57534e">Order pickup ticket</div>
      </div>
      <div style="padding:20px 0 12px">
        <div style="font-size:15px;color:#57534e">Hi ${studentName},</div>
        <div style="margin-top:8px;font-size:13px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#57534e">Order number</div>
        <div style="margin-top:2px;font-size:18px;font-weight:700;color:#292524">${orderNumber}</div>
        <div style="font-size:13px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#57534e">Pickup token</div>
        <div style="margin-top:4px;font-size:36px;line-height:1.1;font-weight:800;color:#065f46">${pickupToken}</div>
        <div style="margin-top:8px;font-size:16px;font-weight:700">${canteenName}</div>
      </div>
      <div style="text-align:center;padding:8px 0 16px">
        <img src="cid:smriti-pickup-qr" alt="Scannable Smriti pickup QR code" width="280" height="280" style="display:block;width:280px;height:280px;max-width:100%;margin:0 auto;background:#ffffff"/>
        <div style="margin-top:8px;font-size:13px;color:#57534e">Scan this QR once when collecting your order. A downloadable PNG is attached if the image is not shown.</div>
        <div style="margin-top:4px;font-size:12px;color:#57534e">QR expires ${expiry}</div>
      </div>
      <div style="border-top:1px solid #e7e5e4;padding-top:12px">
        <div style="font-size:16px;font-weight:700;margin-bottom:4px">Order items</div>
        <table role="presentation" style="width:100%;border-collapse:collapse">${htmlItems}</table>
        <table role="presentation" style="width:100%;border-collapse:collapse;border-top:1px solid #e7e5e4;margin-top:4px">
          <tr><td style="padding:12px 0;font-size:16px;font-weight:700">Total paid</td><td style="padding:12px 0;text-align:right;font-size:16px;font-weight:700">${totalPaid}</td></tr>
        </table>
      </div>
      <div style="padding:22px 0 12px;text-align:center">
        <a href="${trackUrl}" style="display:inline-block;padding:12px 22px;border-radius:8px;background:#047857;color:#ffffff;text-decoration:none;font-size:15px;font-weight:700">Track My Order</a>
      </div>
      <div style="text-align:center;font-size:12px;line-height:1.5;color:#78716c">Keep this ticket private. This QR can be used for one collection only.</div>
    </div>
  `.trim();
  const text = `Smriti order pickup ticket
Hi ${ticket.studentName}
Order number: ${ticket.orderNumber}
Pickup token: ${formatPickupToken(ticket.customerTokenNumber)}
Canteen: ${ticket.canteenName || "Canteen"}

Order items:
${textItems}

Total paid: ${formatRupees(ticket.totalPaidPaise)}
QR expires: ${formatQrExpiry(ticket.qrExpiresAt)}

Scan the attached QR once when collecting your order. A downloadable PNG is attached.
Track My Order: ${link.href}`;

  return {
    from: settings.sender,
    to: [recipient],
    subject: `Smriti pickup ticket ${
      formatPickupToken(ticket.customerTokenNumber)
    }`,
    html,
    text,
    attachments: [
      {
        filename: "smriti-pickup-qr.png",
        content: ticket.qrPngBase64,
        content_id: "smriti-pickup-qr",
        content_type: "image/png",
      },
      {
        filename: "smriti-pickup-qr-download.png",
        content: ticket.qrPngBase64,
        content_type: "image/png",
      },
    ],
  };
}
