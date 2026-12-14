import {
  createServiceClient,
  HttpAuthError,
  requireAuthenticatedUser,
} from "../_shared/auth.ts";
import { corsHeaders, jsonResponse } from "../_shared/cors.ts";
import {
  getTicketEmailSettings,
  sendQueuedTicketEmails,
} from "../_shared/ticketEmail.ts";

function constantTimeEquals(left: string, right: string) {
  const encoder = new TextEncoder();
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  if (!a.length || a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) diff |= a[index] ^ b[index];
  return diff === 0;
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return jsonResponse({ status: "INVALID_REQUEST" }, 405);
  }

  try {
    const settings = getTicketEmailSettings();

    // The gateway JWT check is disabled only for this function so Supabase
    // Cron can call it without a user token. Student calls still validate the
    // bearer token through Auth here; scheduled calls require a second,
    // constant-time checked server secret. Neither secret is logged.
    const dispatchSecret = Deno.env.get("PICKUP_EMAIL_DISPATCH_SECRET") || "";
    const suppliedDispatchSecret =
      request.headers.get("x-smriti-email-dispatch") || "";
    if (
      dispatchSecret &&
      constantTimeEquals(suppliedDispatchSecret, dispatchSecret)
    ) {
      if (!settings) return jsonResponse({ status: "DISABLED" }, 200);
      const adminClient = createServiceClient();
      const result = await sendQueuedTicketEmails(adminClient);
      return jsonResponse({ status: "PROCESSED", ...result }, 200);
    }

    const { adminClient, callerId, role } = await requireAuthenticatedUser(
      request,
    );
    if (role !== "STUDENT") return jsonResponse({ status: "INELIGIBLE" }, 403);
    if (!settings) return jsonResponse({ status: "DISABLED" }, 200);
    const body = await request.json().catch(() => null);
    const orderId = body?.order_id;
    const resend = body?.resend === true;
    if (
      typeof orderId !== "string" ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(orderId)
    ) {
      return jsonResponse({ status: "INVALID_REQUEST" }, 400);
    }

    if (
      settings.testMode &&
      (orderId !== settings.testOrderId || callerId !== settings.testStudentId)
    ) {
      return jsonResponse({ status: "INELIGIBLE" }, 403);
    }

    // The database rechecks that the caller owns this paid order, has a
    // confirmed Auth email and an eligible one-time QR. No recipient is ever
    // accepted from the request body. Automatic requests reuse the unique
    // automatic row; only an explicit UI resend may create a rate-limited row.
    const { data: queued, error: queueError } = await adminClient.rpc(
      "request_pickup_ticket_email",
      {
        p_order_id: orderId,
        p_student_id: callerId,
        p_automatic: !resend,
      },
    );
    if (queueError) {
      console.error("Pickup ticket enqueue failed", {
        orderId,
        code: queueError.code || "QUEUE_REQUEST_FAILED",
      });
      return jsonResponse({ status: "UNAVAILABLE" }, 503);
    }
    if (queued === "INELIGIBLE") {
      return jsonResponse({ status: "INELIGIBLE" }, 409);
    }
    if (queued === "RATE_LIMITED") {
      return jsonResponse({ status: queued }, 429);
    }
    if (queued !== "QUEUED") {
      return jsonResponse({ status: "UNAVAILABLE" }, 503);
    }

    const result = await sendQueuedTicketEmails(adminClient, {
      orderId,
      studentId: callerId,
      automatic: !resend,
    });
    const { data: latestEmail, error: latestEmailError } = await adminClient
      .from("pickup_ticket_emails")
      .select("status")
      .eq("order_id", orderId)
      .eq("student_id", callerId)
      .eq("automatic", !resend)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (latestEmailError) {
      return jsonResponse({ status: "UNAVAILABLE" }, 503);
    }

    const status = latestEmail?.status || (result.claimed ? "SENDING" : queued);
    const httpStatus = status === "SENT" || status === "FAILED" ? 200 : 202;
    return jsonResponse({ status }, httpStatus);
  } catch (error) {
    if (!(error instanceof HttpAuthError)) {
      console.error("Pickup ticket request failed", {
        code: "TICKET_EMAIL_REQUEST_FAILED",
      });
    }
    return jsonResponse(
      { status: "UNAVAILABLE" },
      error instanceof HttpAuthError ? error.status : 500,
    );
  }
});
