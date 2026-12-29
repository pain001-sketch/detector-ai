
import {
  createCaptchaCookie,
  hasValidCaptchaSession
} from "../_captcha.js";

const headers = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store"
};

export async function onRequestGet({ request, env }) {
  try {
    const valid = await hasValidCaptchaSession(request, env);

    return new Response(
      JSON.stringify({
        success: true,
        verified: valid
      }),
      { status: 200, headers }
    );
  } catch {
    return new Response(
      JSON.stringify({ success: false, verified: false }),
      { status: 500, headers }
    );
  }
}

export async function onRequestPost({ request, env }) {
  try {
    if (!env.TURNSTILE_SECRET_KEY || !env.CAPTCHA_SESSION_SECRET) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "Verification is temporarily unavailable."
        }),
        { status: 503, headers }
      );
    }

    const data = await request.json();
    const token = data.token;

    if (
      typeof token !== "string" ||
      !token ||
      token.length > 2048
    ) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "Please complete the CAPTCHA."
        }),
        { status: 400, headers }
      );
    }

    const form = new FormData();
    form.append("secret", env.TURNSTILE_SECRET_KEY);
    form.append("response", token);

    const verification = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        body: form
      }
    );

    if (!verification.ok) {
      throw new Error("Turnstile verification failed.");
    }

    const result = await verification.json();

    if (
      !result.success ||
      result.hostname !== "detectorai.pages.dev"
    ) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "CAPTCHA verification failed. Please try again."
        }),
        { status: 403, headers }
      );
    }

    const cookie = await createCaptchaCookie(env);

    return new Response(
      JSON.stringify({
        success: true,
        expires_in: 600
      }),
      {
        status: 200,
        headers: {
          ...headers,
          "Set-Cookie": cookie
        }
      }
    );

  } catch {
    return new Response(
      JSON.stringify({
        success: false,
        error: "Verification could not be completed."
      }),
      { status: 500, headers }
    );
  }
}
