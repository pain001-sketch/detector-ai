
import {
  generateCreditCode,
  hashCreditCode,
  encryptCreditCode
} from "../_credits.js";

const CREDIT_PACKAGES = {
  "249": { credits: 10, name: "Small package" },
  "499": { credits: 25, name: "Large package" }
};

function response(message, status = 200) {
  return new Response(message, {
    status,
    headers: { "Content-Type": "text/plain" }
  });
}

function hexToBytes(hex) {
  return new Uint8Array(
    hex.match(/.{2}/g).map(value => parseInt(value, 16))
  );
}

async function verifyStripeSignature(payload, signatureHeader, secret) {
  if (!signatureHeader || !secret) return false;

  const parts = signatureHeader.split(",");
  const timestampPart = parts.find(part => part.startsWith("t="));
  const signatures = parts
    .filter(part => part.startsWith("v1="))
    .map(part => part.substring(3));

  if (!timestampPart || signatures.length === 0) return false;

  const timestamp = Number(timestampPart.substring(2));

  if (
    !Number.isSafeInteger(timestamp) ||
    Math.abs(Date.now() / 1000 - timestamp) > 300
  ) {
    return false;
  }

  const signedPayload = `${timestamp}.${payload}`;

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"]
  );

  for (const signature of signatures) {
    if (!/^[a-f0-9]{64}$/i.test(signature)) continue;

    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      hexToBytes(signature),
      new TextEncoder().encode(signedPayload)
    );

    if (valid) return true;
  }

  return false;
}

export async function onRequestPost({ request, env }) {
  try {
    if (
      !env.STRIPE_WEBHOOK_SECRET ||
      !env.CREDIT_CODE_SECRET ||
      !env.DB
    ) {
      return response("Webhook is not configured.", 503);
    }

    const rawBody = await request.text();
    const signature = request.headers.get("Stripe-Signature");

    const valid = await verifyStripeSignature(
      rawBody,
      signature,
      env.STRIPE_WEBHOOK_SECRET
    );

    if (!valid) {
      return response("Invalid Stripe signature.", 400);
    }

    const event = JSON.parse(rawBody);

    const supportedEvents = [
      "checkout.session.completed",
      "checkout.session.async_payment_succeeded"
    ];

    if (!supportedEvents.includes(event.type)) {
      return response("Event ignored.");
    }

    const session = event.data?.object;

    if (
      !session ||
      session.mode !== "payment" ||
      session.payment_status !== "paid"
    ) {
      return response("Payment not completed.");
    }

    if (
      session.currency !== "eur" ||
      !Number.isSafeInteger(session.amount_total)
    ) {
      return response("Invalid payment details.", 400);
    }

    const statements = [];

    statements.push(
      env.DB.prepare(`
        INSERT OR IGNORE INTO stripe_events
        (event_id, event_type, processed_at)
        VALUES (?, ?, ?)
      `).bind(
        event.id,
        event.type,
        new Date().toISOString()
      )
    );

    if (session.metadata?.order_type === "credits") {
      const expected = CREDIT_PACKAGES[String(session.amount_total)];

      if (
        !expected ||
        session.metadata.credits !== String(expected.credits)
      ) {
        return response("Invalid credit purchase.", 400);
      }

      const code = await generateCreditCode();
      const codeHash = await hashCreditCode(code, env);
      const encryptedCode = await encryptCreditCode(code, env);
      const codeId = crypto.randomUUID();

      statements.push(
        env.DB.prepare(`
          INSERT OR IGNORE INTO credit_codes
          (
            id,
            code_hash,
            code_encrypted,
            credits_total,
            credits_remaining,
            created_at,
            stripe_session_id
          )
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).bind(
          codeId,
          codeHash,
          encryptedCode,
          expected.credits,
          expected.credits,
          new Date().toISOString(),
          session.id
        )
      );
    } else if (session.metadata?.order_type !== "donation") {
      return response("Unknown purchase type.", 400);
    }

    await env.DB.batch(statements);

    return response("Webhook processed.");

  } catch {
    return response("Webhook processing failed.", 500);
  }
}
