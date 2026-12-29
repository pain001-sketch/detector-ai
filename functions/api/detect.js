
import { hasValidCaptchaSession } from "../_captcha.js";

async function getVisitorUsage(request, env) {
  if (!env.DB || !env.RATE_LIMIT_SALT) {
    throw new Error("Database configuration is incomplete.");
  }

  const ip = request.headers.get("CF-Connecting-IP");

  if (!ip) {
    throw new Error("Visitor IP is unavailable.");
  }

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(env.RATE_LIMIT_SALT),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(ip)
  );

  const ipHash = Array.from(new Uint8Array(signature))
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");

  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Bucharest",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());

  const dateParts = Object.fromEntries(
    parts.map(part => [part.type, part.value])
  );

  const day = `${dateParts.year}-${dateParts.month}-${dateParts.day}`;

  const record = await env.DB.prepare(`
    SELECT count FROM daily_usage
    WHERE day = ? AND ip_hash = ?
  `).bind(day, ipHash).first();

  const used = record ? Number(record.count) : 0;

  return Math.max(0, 2 - used);
}

// Retrieve remaining checks without using one.
export async function onRequestGet({ request, env }) {
  try {
    const remaining = await getVisitorUsage(request, env);

    return Response.json({
      success: true,
      remaining_checks: remaining
    });
  } catch {
    return Response.json(
      { success: false, error: "Could not retrieve daily usage." },
      { status: 500 }
    );
  }
}

export async function onRequestPost({ request, env }) {
  let reserved = false;
  let day;
  let ipHash;

  try {
    // CAPTCHA session must be valid before image analysis.
    const captchaValid = await hasValidCaptchaSession(request, env);

    if (!captchaValid) {
      return Response.json(
        {
          success: false,
          captcha_required: true,
          error: "Please complete the CAPTCHA verification."
        },
        { status: 403 }
      );
    }

    const form = await request.formData();
    const file =
      form.get("image") ||
      form.get("file") ||
      form.get("media");

    if (!file || typeof file.arrayBuffer !== "function") {
      return Response.json(
        { success: false, error: "Please upload an image." },
        { status: 400 }
      );
    }

    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      return Response.json(
        { success: false, error: "Only JPG, PNG and WEBP images are supported." },
        { status: 400 }
      );
    }

    if (file.size > 10 * 1024 * 1024) {
      return Response.json(
        { success: false, error: "The image must be smaller than 10 MB." },
        { status: 400 }
      );
    }

    if (
      !env.DB ||
      !env.RATE_LIMIT_SALT ||
      !env.SIGHTENGINE_API_USER ||
      !env.SIGHTENGINE_API_SECRET
    ) {
      throw new Error("Server configuration is incomplete.");
    }

    const ip = request.headers.get("CF-Connecting-IP");

    if (!ip) {
      throw new Error("Visitor IP is unavailable.");
    }

    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(env.RATE_LIMIT_SALT),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );

    const signature = await crypto.subtle.sign(
      "HMAC",
      key,
      new TextEncoder().encode(ip)
    );

    ipHash = Array.from(new Uint8Array(signature))
      .map(b => b.toString(16).padStart(2, "0"))
      .join("");

    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Bucharest",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(new Date());

    const dateParts = Object.fromEntries(
      parts.map(part => [part.type, part.value])
    );

    day = `${dateParts.year}-${dateParts.month}-${dateParts.day}`;

    const reservation = await env.DB.prepare(`
      INSERT INTO daily_usage (day, ip_hash, count)
      VALUES (?, ?, 1)
      ON CONFLICT(day, ip_hash)
      DO UPDATE SET count = count + 1
      WHERE count < 2
      RETURNING count
    `).bind(day, ipHash).first();

    if (!reservation) {
      return Response.json(
        {
          success: false,
          remaining_checks: 0,
          error: "You have used your two free checks for today. Please try again tomorrow."
        },
        { status: 429 }
      );
    }

    reserved = true;

    const sightForm = new FormData();
    sightForm.append("media", file, file.name || "upload");
    sightForm.append("models", "genai");
    sightForm.append("api_user", env.SIGHTENGINE_API_USER);
    sightForm.append("api_secret", env.SIGHTENGINE_API_SECRET);

    const response = await fetch(
      "https://api.sightengine.com/1.0/check.json",
      {
        method: "POST",
        body: sightForm
      }
    );

    const result = await response.json();

    if (!response.ok || result.status !== "success") {
      throw new Error("Image analysis provider failed.");
    }

    const score = Number(result.type?.ai_generated);

    if (!Number.isFinite(score) || score < 0 || score > 1) {
      throw new Error("Invalid analysis score.");
    }

    return Response.json({
      success: true,
      ai_generated: score,
      remaining_checks: 2 - reservation.count
    });

  } catch {
    if (reserved && day && ipHash && env.DB) {
      try {
        await env.DB.prepare(`
          UPDATE daily_usage
          SET count = count - 1
          WHERE day = ? AND ip_hash = ? AND count > 0
        `).bind(day, ipHash).run();
      } catch {
        // Preserve the original error.
      }
    }

    return Response.json(
      {
        success: false,
        error: "The image could not be analyzed. Please try again."
      },
      { status: 500 }
    );
  }
}
