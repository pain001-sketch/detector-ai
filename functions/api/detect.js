
export async function onRequestPost({ request, env }) {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  };

  const json = (data, status = 200) =>
    new Response(JSON.stringify(data), { status, headers });

  try {
    if (!env.SIGHTENGINE_API_USER || !env.SIGHTENGINE_API_SECRET) {
      return json({ error: "Detection service is not configured." }, 500);
    }

    const contentType = request.headers.get("content-type") || "";
    if (!contentType.includes("multipart/form-data")) {
      return json({ error: "Please upload an image." }, 400);
    }

    const form = await request.formData();
    const file = form.get("image");

    if (!file || typeof file === "string" || typeof file.arrayBuffer !== "function") {
      return json({ error: "No image was provided." }, 400);
    }

    const allowedTypes = ["image/jpeg", "image/png", "image/webp"];

    if (!allowedTypes.includes(file.type)) {
      return json({ error: "Only JPG, PNG and WEBP images are supported." }, 400);
    }

    if (file.size === 0 || file.size > 10 * 1024 * 1024) {
      return json({ error: "Image must be between 1 byte and 10 MB." }, 400);
    }

    const apiForm = new FormData();
    apiForm.append("media", file, "upload");
    apiForm.append("models", "genai");
    apiForm.append("api_user", env.SIGHTENGINE_API_USER);
    apiForm.append("api_secret", env.SIGHTENGINE_API_SECRET);

    const response = await fetch(
      "https://api.sightengine.com/1.0/check.json",
      {
        method: "POST",
        body: apiForm
      }
    );

    if (!response.ok) {
      return json({ error: "The detection provider could not process this image." }, 502);
    }

    const result = await response.json();

    if (result.status !== "success" ||
        typeof result.type?.ai_generated !== "number") {
      return json({ error: "The detection provider returned an invalid result." }, 502);
    }

    return json({
      success: true,
      ai_generated: result.type.ai_generated
    });

  } catch {
    return json({ error: "Something went wrong while analyzing the image." }, 500);
  }
}
