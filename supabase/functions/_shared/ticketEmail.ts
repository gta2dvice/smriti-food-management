import { createServiceClient } from "./auth.ts";
import { buildSignedQrPayload } from "./qr.mjs";
import QRCode from "npm:qrcode@1.5.4";
import {
  buildPickupTicketEmailMessage,
  pngBase64FromDataUrl,
  resolveTicketEmailSettings,
} from "./ticketEmailConfig.mjs";

type TicketEmailSettings = NonNullable<
  ReturnType<typeof getTicketEmailSettings>
>;

export function getTicketEmailSettings() {
  return resolveTicketEmailSettings({
    PICKUP_EMAIL_ENABLED: Deno.env.get("PICKUP_EMAIL_ENABLED"),
    PICKUP_EMAIL_TEST_MODE: Deno.env.get("PICKUP_EMAIL_TEST_MODE"),
    PICKUP_EMAIL_TEST_RECIPIENT: Deno.env.get("PICKUP_EMAIL_TEST_RECIPIENT"),
    PICKUP_EMAIL_TEST_ORDER_ID: Deno.env.get("PICKUP_EMAIL_TEST_ORDER_ID"),
    PICKUP_EMAIL_TEST_STUDENT_ID: Deno.env.get("PICKUP_EMAIL_TEST_STUDENT_ID"),
    PICKUP_EMAIL_RESEND_KEY: Deno.env.get("PICKUP_EMAIL_RESEND_KEY"),
    PICKUP_EMAIL_FROM: Deno.env.get("PICKUP_EMAIL_FROM"),
    PICKUP_EMAIL_DISPATCH_SECRET: Deno.env.get("PICKUP_EMAIL_DISPATCH_SECRET"),
    APP_PUBLIC_URL: Deno.env.get("APP_PUBLIC_URL"),
    QR_SIGNING_SECRET: Deno.env.get("QR_SIGNING_SECRET"),
  });
}

type TicketEmailClaim = {
  id: string;
  order_id: string;
  recipient?: string;
  attempt: number;
};

type ActivePickupQr = {
  id: string;
  order_id: string;
  status: string;
  expires_at: string;
  nonce: string;
};

export type TicketEmailTarget = {
  orderId: string;
  studentId: string;
  automatic: boolean;
};

function safeProviderLogValue(value: unknown) {
  const code = String(value ?? "").toUpperCase();
  return /^[A-Z0-9_-]{1,128}$/.test(code) ? code : null;
}

async function updateQueueRow(
  client: ReturnType<typeof createServiceClient>,
  job: TicketEmailClaim,
  status: "SENDING" | "SENT" | "FAILED",
  errorCode: string | null,
) {
  const { error } = await client.from("pickup_ticket_emails")
    .update({
      status,
      updated_at: new Date().toISOString(),
      last_error_code: errorCode,
    })
    .eq("id", job.id)
    .eq("status", "SENDING")
    .eq("attempts", job.attempt);
  if (error) {
    console.error("Pickup ticket queue update failed", {
      emailJobId: job.id,
      code: error.code || "QUEUE_UPDATE_FAILED",
    });
    throw error;
  }
}

async function claimTicketEmailJobs(
  client: ReturnType<typeof createServiceClient>,
  settings: TicketEmailSettings,
  target?: TicketEmailTarget,
) {
  if (settings.testMode) {
    if (
      target && (target.orderId !== settings.testOrderId ||
        target.studentId !== settings.testStudentId)
    ) return [] as TicketEmailClaim[];
    const { data, error } = await client.rpc(
      "claim_pickup_ticket_email_for_test",
      {
        p_order_id: settings.testOrderId,
        p_student_id: settings.testStudentId,
      },
    );
    if (error) throw error;
    return (data || []) as TicketEmailClaim[];
  }

  if (target) {
    const { data, error } = await client.rpc(
      "claim_pickup_ticket_email_for_student",
      {
        p_order_id: target.orderId,
        p_student_id: target.studentId,
        p_automatic: target.automatic,
      },
    );
    if (error) throw error;
    return (data || []) as TicketEmailClaim[];
  }

  const { data, error } = await client.rpc("claim_pickup_ticket_emails");
  if (error) throw error;
  return (data || []) as TicketEmailClaim[];
}

/**
 * Claims only a student's requested order when `target` is supplied. The
 * service-only batch mode is for trusted payment workers and the scheduled
 * queue dispatcher. Database claim functions independently enforce payment,
 * owner, verified email, canteen flag and active QR validity.
 */
export async function sendQueuedTicketEmails(
  client: ReturnType<typeof createServiceClient>,
  target?: TicketEmailTarget,
) {
  const settings = getTicketEmailSettings();
  if (!settings) return { claimed: 0, sent: 0 };

  const jobs = await claimTicketEmailJobs(client, settings, target);
  let sent = 0;
  await Promise.all(jobs.map(async (job) => {
    let ticket: Record<string, unknown>;
    try {
      const { data: order, error: orderError } = await client.from("orders")
        .select(
          "id, order_number, customer_name_snapshot, student_id, customer_token_number, total_paise, payment_status, shops(name_en, name_hi), order_items(name_snapshot_en, name_snapshot_hi, quantity, line_total_paise)",
        )
        .eq("id", job.order_id)
        .eq("payment_status", "PAID")
        .maybeSingle();
      if (
        orderError || !order || !Array.isArray(order.order_items) ||
        !order.order_items.length
      ) {
        await updateQueueRow(
          client,
          job,
          "SENDING",
          "ORDER_DETAILS_UNAVAILABLE",
        );
        console.warn("Pickup ticket preparation deferred", {
          emailJobId: job.id,
          attempt: job.attempt,
          code: "ORDER_DETAILS_UNAVAILABLE",
        });
        return;
      }

      const { data: qrRowData, error: qrError } = await client.rpc(
        "ensure_order_qr_token",
        { p_order_id: job.order_id },
      ).single();
      const qrRow = qrRowData as ActivePickupQr | null;
      if (
        qrError || !qrRow || qrRow.order_id !== job.order_id ||
        qrRow.status !== "ACTIVE"
      ) {
        await updateQueueRow(client, job, "SENDING", "QR_LOOKUP_FAILED");
        console.warn("Pickup ticket preparation deferred", {
          emailJobId: job.id,
          attempt: job.attempt,
          code: "QR_LOOKUP_FAILED",
        });
        return;
      }
      const expiresAtMs = new Date(qrRow.expires_at).getTime();
      if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
        await updateQueueRow(client, job, "FAILED", "QR_EXPIRED");
        console.warn("Pickup ticket was not sent", {
          emailJobId: job.id,
          attempt: job.attempt,
          code: "QR_EXPIRED",
        });
        return;
      }

      const qrPayload = await buildSignedQrPayload({
        tokenId: qrRow.id,
        orderId: job.order_id,
        nonce: qrRow.nonce,
        expiresAtMs,
        secret: settings.qrSigningSecret,
      });
      const qrDataUrl = await QRCode.toDataURL(qrPayload, {
        type: "image/png",
        errorCorrectionLevel: "M",
        width: 320,
        margin: 4,
        color: { dark: "#000000", light: "#ffffff" },
      });
      const shop = Array.isArray(order.shops) ? order.shops[0] : order.shops;
      ticket = {
        recipient: job.recipient,
        orderId: order.id,
        orderNumber: order.order_number,
        studentName: order.customer_name_snapshot,
        customerTokenNumber: order.customer_token_number,
        canteenName: shop?.name_en || shop?.name_hi || "",
        totalPaidPaise: order.total_paise,
        qrExpiresAt: qrRow.expires_at,
        qrPngBase64: pngBase64FromDataUrl(qrDataUrl),
        items: order.order_items.map((item: Record<string, unknown>) => ({
          name: item.name_snapshot_en || item.name_snapshot_hi || "",
          quantity: item.quantity,
          lineTotalPaise: item.line_total_paise,
        })),
      };
    } catch {
      await updateQueueRow(client, job, "SENDING", "TICKET_PREPARATION_FAILED");
      console.warn("Pickup ticket preparation deferred", {
        emailJobId: job.id,
        attempt: job.attempt,
        code: "TICKET_PREPARATION_FAILED",
      });
      return;
    }

    let requestBody: string;
    try {
      requestBody = JSON.stringify(
        buildPickupTicketEmailMessage(settings, ticket),
      );
    } catch {
      await updateQueueRow(client, job, "FAILED", "TICKET_CONTENT_INVALID");
      console.error("Pickup ticket content rejected before send", {
        emailJobId: job.id,
        attempt: job.attempt,
        code: "TICKET_CONTENT_INVALID",
      });
      return;
    }

    let status: "SENDING" | "SENT" | "FAILED" = "SENDING";
    let errorCode: string | null = null;
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${settings.apiKey}`,
          "Content-Type": "application/json",
          // Retain the stable queue-row key across network retries.
          "Idempotency-Key": `smriti-pickup-ticket/${job.id}`,
        },
        body: requestBody,
        signal: AbortSignal.timeout(8_000),
      });
      const responseBody = await response.json().catch(() => null);
      if (response.ok) {
        status = "SENT";
        sent += 1;
        console.info("Pickup ticket accepted by Resend", {
          emailJobId: job.id,
          attempt: job.attempt,
          resendMessageId: safeProviderLogValue(responseBody?.id) || undefined,
        });
      } else {
        const retryable = response.status === 408 || response.status === 409 ||
          response.status === 429 || response.status >= 500;
        status = retryable ? "SENDING" : "FAILED";
        errorCode = safeProviderLogValue(responseBody?.name) ||
          (response.status === 429
            ? "RESEND_RATE_LIMITED"
            : retryable
            ? "RESEND_TEMPORARY_FAILURE"
            : "RESEND_REJECTED");
        console.warn("Pickup ticket rejected by Resend", {
          emailJobId: job.id,
          attempt: job.attempt,
          httpStatus: response.status,
          code: errorCode,
        });
      }
    } catch (error) {
      errorCode = error instanceof DOMException && error.name === "TimeoutError"
        ? "RESEND_TIMEOUT"
        : "RESEND_NETWORK_ERROR";
      console.warn("Pickup ticket delivery deferred", {
        emailJobId: job.id,
        attempt: job.attempt,
        code: errorCode,
      });
    }

    await updateQueueRow(client, job, status, errorCode);
  }));
  return { claimed: jobs.length, sent };
}
