
export async function onRequestPost({ request, env }) {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  };

  try {
    if (!env.TURNSTILE_SECRET_KEY || !env.CONTACT_EMAIL) {
      return new Response(
        JSON.stringify({ success: false, error: "Service unavailable." }),
        { status: 503, headers }
      );
    }

    const data = await request.json();
    const token = data.token;

    if (typeof token !== "string" || token.length > 2048 || !token) {
      return new Response(
        JSON.stringify({ success: false, error: "Verification required." }),
        { status: 400, headers }
      );
    }

    const formData = new FormData();
    formData.append("secret", env.TURNSTILE_SECRET_KEY);
    formData.append("response", token);

    const verification = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        body: formData
      }
    );

    if (!verification.ok) {
      throw new Error("Verification service unavailable.");
    }

    const result = await verification.json();

    if (!result.success || result.hostname !== "detectorai.pages.dev") {
      return new Response(
        JSON.stringify({
          success: false,
          error: "Verification failed. Please try again."
        }),
        { status: 403, headers }
      );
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
        error: "Something went wrong. Please try again."
      }),
      { status: 500, headers }
    );
  }
}
