
const ALPHABET = "0123456789ABCDEF";

function bytesToHex(bytes) {
  return Array.from(bytes)
    .map(byte => byte.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

function hexToBytes(hex) {
  return new Uint8Array(
    hex.match(/.{2}/g).map(value => parseInt(value, 16))
  );
}

function bytesToBase64(bytes) {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function base64ToBytes(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function normalizeCode(code) {
  return String(code || "")
    .toUpperCase()
    .replace(/[^A-F0-9]/g, "");
}

async function getEncryptionKey(secret) {
  const material = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(secret)
  );

  return crypto.subtle.importKey(
    "raw",
    material,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function generateCreditCode() {
  const random = crypto.getRandomValues(new Uint8Array(12));
  const hex = bytesToHex(random);

  return `DAI-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 24)}`;
}

export async function hashCreditCode(code, env) {
  if (!env.CREDIT_CODE_SECRET) {
    throw new Error("Credit code secret is missing.");
  }

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(env.CREDIT_CODE_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const normalized = normalizeCode(code);

  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(normalized)
  );

  return bytesToHex(new Uint8Array(signature));
}

export async function encryptCreditCode(code, env) {
  if (!env.CREDIT_CODE_SECRET) {
    throw new Error("Credit code secret is missing.");
  }

  const key = await getEncryptionKey(env.CREDIT_CODE_SECRET);
  const iv = crypto.getRandomValues(new Uint8Array(12));

  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(code)
  );

  const combined = new Uint8Array(
    iv.length + encrypted.byteLength
  );

  combined.set(iv);
  combined.set(new Uint8Array(encrypted), iv.length);

  return bytesToBase64(combined);
}

export async function decryptCreditCode(encryptedValue, env) {
  if (!env.CREDIT_CODE_SECRET) {
    throw new Error("Credit code secret is missing.");
  }

  const combined = base64ToBytes(encryptedValue);
  const iv = combined.slice(0, 12);
  const encrypted = combined.slice(12);

  const key = await getEncryptionKey(env.CREDIT_CODE_SECRET);

  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    key,
    encrypted
  );

  return new TextDecoder().decode(decrypted);
}
