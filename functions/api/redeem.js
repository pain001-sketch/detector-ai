
import { hasValidCaptchaSession } from "../_captcha.js";
import { hashCreditCode } from "../_credits.js";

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

async function refundCredit(env, codeId) {
  await env.DB.prepare(`
    UPDATE credit_codes
    SET credits_remaining = credits_remaining + 1
    WHERE id = ? AND credits_remaining < credits_total
  `).bind(codeId).run();
}

export async function onRequestPost({ request, env }) {
  let reservedCodeId = null;

  try {
    if (!await hasValidCaptchaSession(request, env)) {
      return json({
        success: false,
        captcha_required: true,
        error: "Please complete CAPTCHA verification."
      }, 403);
    }

    if (!env.DB || !env.CREDIT_CODE_SECRET ||
        !env.SIGHTENGINE_API_USER || !env.SIGHTENGINE_API_SECRET) {
      return json({
        success: false,
        error: "The paid detection service is not configured."
      }, 503);
    }

    const form = await request.formData();
    const image = form.get("image");
    const code = form.get("code");

    if (!(image instanceof File) || !image.size) {
      return json({
        success: false,
        error: "Please select an image."
      }, 400);
    }

    if (image.size > 10 * 1024 * 1024) {
      return json({
        success: false,
        error: "The image must be smaller than 10 MB."
      }, 400);
    }

    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp"
    ];

    if (!allowedTypes.includes(image.type)) {
      return json({
        success: false,
        error: "Only JPG, PNG and WEBP images are supported."
      }, 400);
    }

    if (typeof code !== "string" || code.length > 100) {
      return json({
        success: false,
        error: "Please enter a valid credit code."
      }, 400);
    }

    const codeHash = await hashCreditCode(code, env);

    // Atomically reserve one credit. Concurrent requests cannot
    // spend the same remaining credit.
    const reservation = await env.DB.prepare(`
      UPDATE credit_codes
      SET credits_remaining = credits_remaining - 1
      WHERE code_hash = ? AND credits_remaining > 0
      RETURNING id, credits_remaining
    `).bind(codeHash).first();

    if (!reservation) {
      return json({
        success: false,
        error: "Invalid credit code or no credits remaining."
      }, 403);
    }

    reservedCodeId = reservation.id;

    const analysisForm = new FormData();
    analysisForm.append("media", image, image.name || "image");
    analysisForm.append("models", "genai");
    analysisForm.append("api_user", env.SIGHTENGINE_API_USER);
    analysisForm.append("api_secret", env.SIGHTENGINE_API_SECRET);

    const analysisResponse = await fetch(
      "https://api.sightengine.com/1.0/check.json",
      {
        method: "POST",
        body: analysisForm
      }
    );

    if (!analysisResponse.ok) {
      throw new Error("Image analysis provider unavailable.");
    }

    const result = await analysisResponse.json();

    if (
      result.status !== "success" ||
      typeof result.type?.ai_generated !== "number"
    ) {
      throw new Error("Image analysis failed.");
    }

    const remaining = await env.DB.prepare(`
      SELECT credits_remaining
      FROM credit_codes
      WHERE id = ?
    `).bind(reservedCodeId).first();

    await env.DB.prepare(`
      INSERT INTO credit_transactions
      (id, code_id, amount, transaction_type, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).bind(
      crypto.randomUUID(),
      reservedCodeId,
      -1,
      "redemption",
      new Date().toISOString()
    ).run();

    return json({
      success: true,
      ai_generated: result.type.ai_generated,
      remaining_credits: remaining.credits_remaining
    });

  } catch {
    if (reservedCodeId) {
      try {
        await refundCredit(env, reservedCodeId);
      } catch {
        // Keep the original error response.
      }
    }

    return json({
      success: false,
      error: "Image analysis could not be completed. Your credit has been refunded if it was reserved."
    }, 502);
  }
}
