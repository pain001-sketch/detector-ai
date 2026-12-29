
import { decryptCreditCode } from "../_credits.js";

const HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store"
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: HEADERS
  });
}

export async function onRequestPost({ request, env }) {
  try {
    if (!env.STRIPE_SECRET_KEY || !env.CREDIT_CODE_SECRET || !env.DB) {
      return json({
        success: false,
        error: "Credit retrieval is temporarily unavailable."
      }, 503);
    }

    const origin = request.headers.get("Origin");

    if (origin && origin !== "https://detectorai.pages.dev") {
      return json({
        success: false,
        error: "Invalid request origin."
      }, 403);
    }

    const data = await request.json();
    const sessionId = data.session_id;

    if (
      typeof sessionId !== "string" ||
      !/^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId)
    ) {
      return json({
        success: false,
        error: "Invalid checkout session."
      }, 400);
    }

    const stripeResponse = await fetch(
      `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`,
      {
        headers: {
          "Authorization": `Bearer ${env.STRIPE_SECRET_KEY}`
        }
      }
    );

    if (!stripeResponse.ok) {
      return json({
        success: false,
        error: "Unable to verify payment."
      }, 400);
    }

    const session = await stripeResponse.json();

    const usingLiveKey = env.STRIPE_SECRET_KEY.startsWith("sk_live_");

    if (
      session.id !== sessionId ||
      session.mode !== "payment" ||
      session.payment_status !== "paid" ||
      session.currency !== "eur" ||
      session.livemode !== usingLiveKey
    ) {
      return json({
        success: false,
        error: "Payment has not been confirmed."
      }, 403);
    }

    if (session.metadata?.order_type !== "credits") {
      return json({
        success: false,
        error: "This payment did not purchase credits."
      }, 400);
    }

    const packages = {
      "249": 10,
      "499": 25
    };

    const expectedCredits = packages[String(session.amount_total)];

    if (
      !expectedCredits ||
      session.metadata.credits !== String(expectedCredits)
    ) {
      return json({
        success: false,
        error: "Invalid purchase details."
      }, 400);
    }

    const record = await env.DB.prepare(`
      SELECT code_encrypted, credits_total, credits_remaining
      FROM credit_codes
      WHERE stripe_session_id = ?
    `).bind(sessionId).first();

    if (!record) {
      return json({
        success: false,
        pending: true,
        error: "Your payment is confirmed. Your credit code is being prepared. Please try again shortly."
      }, 202);
    }

    const code = await decryptCreditCode(
      record.code_encrypted,
      env
    );

    return json({
      success: true,
      code,
      credits_total: record.credits_total,
      remaining_credits: record.credits_remaining
    });

  } catch {
    return json({
      success: false,
      error: "Unable to retrieve your credit code."
    }, 500);
  }
}
