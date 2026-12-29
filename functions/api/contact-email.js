
import { hasValidCaptchaSession } from "../_captcha.js";

export async function onRequestPost({ request, env }) {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  };

  try {
    if (!await hasValidCaptchaSession(request, env)) {
      return new Response(
        JSON.stringify({
          success: false,
          captcha_required: true,
          error: "Please complete CAPTCHA verification."
        }),
        { status: 403, headers }
      );
    }

    if (!env.CONTACT_EMAIL) {
      throw new Error("Contact email is not configured.");
    }

    return new Response(
      JSON.stringify({
        success: true,
        email: env.CONTACT_EMAIL
      }),
      { status: 200, headers }
    );

  } catch {
    return new Response(
      JSON.stringify({
        success: false,
        error: "Contact information is temporarily unavailable."
      }),
      { status: 500, headers }
    );
  }
}
