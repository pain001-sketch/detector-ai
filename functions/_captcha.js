
const COOKIE_NAME = "detector_captcha";
const SESSION_DURATION = 10 * 60 * 1000;

async function getSigningKey(secret) {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export async function createCaptchaCookie(env) {
  if (!env.CAPTCHA_SESSION_SECRET) {
    throw new Error("CAPTCHA session secret is missing.");
  }

  const expires = Date.now() + SESSION_DURATION;
  const payload = String(expires);
  const key = await getSigningKey(env.CAPTCHA_SESSION_SECRET);

  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(payload)
  );

  const hex = Array.from(new Uint8Array(signature))
    .map(byte => byte.toString(16).padStart(2, "0"))
    .join("");

  return `${COOKIE_NAME}=${payload}.${hex}; Max-Age=600; Path=/; Secure; HttpOnly; SameSite=Strict`;
}

export async function hasValidCaptchaSession(request, env) {
  if (!env.CAPTCHA_SESSION_SECRET) return false;

  const cookieHeader = request.headers.get("Cookie") || "";
  const cookie = cookieHeader
    .split(";")
    .map(value => value.trim())
    .find(value => value.startsWith(`${COOKIE_NAME}=`));

  if (!cookie) return false;

  const value = cookie.substring(COOKIE_NAME.length + 1);
  const separator = value.indexOf(".");

  if (separator === -1) return false;

  const payload = value.substring(0, separator);
  const signatureHex = value.substring(separator + 1);
  const expires = Number(payload);

  if (
    !Number.isSafeInteger(expires) ||
    expires <= Date.now() ||
    expires > Date.now() + SESSION_DURATION + 5000 ||
    !/^[a-f0-9]{64}$/i.test(signatureHex)
  ) {
    return false;
  }

  try {
    const signature = new Uint8Array(
      signatureHex.match(/.{2}/g).map(byte => parseInt(byte, 16))
    );

    const key = await getSigningKey(env.CAPTCHA_SESSION_SECRET);

    return await crypto.subtle.verify(
      "HMAC",
      key,
      signature,
      new TextEncoder().encode(payload)
    );
  } catch {
    return false;
  }
}
