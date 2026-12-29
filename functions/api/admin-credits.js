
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

function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") {
    return false;
  }

  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);

  for (let i = 0; i < length; i++) {
    difference |=
      (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }

  return difference === 0;
}

export async function onRequestGet({ request, env }) {
  try {
    if (!env.ADMIN_SECRET || !env.CREDIT_CODE_SECRET || !env.DB) {
      return json({
        success: false,
        error: "Admin service is not configured."
      }, 503);
    }

    const suppliedSecret = request.headers.get("X-Admin-Secret");

    if (!constantTimeEqual(suppliedSecret, env.ADMIN_SECRET)) {
      return json({
        success: false,
        error: "Unauthorized."
      }, 401);
    }

    const result = await env.DB.prepare(`
      SELECT
        id,
        code_encrypted,
        credits_total,
        credits_remaining,
        created_at,
        stripe_session_id
      FROM credit_codes
      ORDER BY created_at DESC
    `).all();

    const records = [];

    for (const row of result.results || []) {
      const code = await decryptCreditCode(
        row.code_encrypted,
        env
      );

      records.push({
        id: row.id,
        code,
        credits_total: row.credits_total,
        credits_remaining: row.credits_remaining,
        credits_used:
          row.credits_total - row.credits_remaining,
        created_at: row.created_at,
        stripe_session_id: row.stripe_session_id
      });
    }

    return json({
      success: true,
      total_codes: records.length,
      codes: records
    });

  } catch {
    return json({
      success: false,
      error: "Unable to load credit records."
    }, 500);
  }
}
