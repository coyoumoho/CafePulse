// Edge-safe JWT secret loader (usable from both the Node runtime route
// handlers and the Edge middleware — no node:crypto or database imports).

const DEV_FALLBACK_SECRET = "cafepulse-insecure-dev-secret-change-me";

export function getJwtSecret(): Uint8Array {
  const secret = process.env.JWT_SECRET || DEV_FALLBACK_SECRET;
  return new TextEncoder().encode(secret);
}
