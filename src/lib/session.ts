/**
 * Dashboard session cookie.
 *
 * 2026-11-29. The previous scheme set the cookie's value to the DASHBOARD_PASSWORD itself and the
 * middleware compared `cookie === password`. That meant:
 *   * anyone who obtained the cookie once held the password, valid for 30 days, with no way to
 *     revoke it short of changing the env var;
 *   * the `secure` flag was not set, so the cleartext password went over plain HTTP if the host ever
 *     served one;
 *   * the comparison was not constant time;
 *   * and with DASHBOARD_PASSWORD unset it FAILED OPEN -- `auth/route.ts` accepted any password and
 *     the middleware skipped auth entirely, so a deploy that forgot the variable was a fully public
 *     dashboard with write access to the bots.
 *
 * The cookie is now `<issuedAtMs>.<hmacSHA256(secret, issuedAtMs)>`, base64url. The secret never
 * leaves the server, the token expires on its own, and verification is constant time. Web Crypto is
 * used rather than node:crypto because the middleware runs on the Edge runtime.
 */

const MAX_AGE_MS = 1000 * 60 * 60 * 24 * 14; // 14 days
export const COOKIE_NAME = "dashboard_session";

function b64url(bytes: ArrayBuffer): string {
  let s = "";
  const view = new Uint8Array(bytes);
  for (let i = 0; i < view.length; i++) s += String.fromCharCode(view[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sign(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return b64url(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)));
}

/** Constant-time string compare, so a wrong token cannot be guessed byte by byte from timing. */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function issueToken(secret: string): Promise<string> {
  const issued = String(Date.now());
  return `${issued}.${await sign(secret, issued)}`;
}

export async function verifyToken(secret: string, token: string | undefined): Promise<boolean> {
  if (!secret || !token) return false;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return false;
  const issued = token.slice(0, dot);
  const mac = token.slice(dot + 1);
  const ts = Number(issued);
  if (!Number.isFinite(ts) || Date.now() - ts > MAX_AGE_MS || ts > Date.now() + 60_000) return false;
  return timingSafeEqual(mac, await sign(secret, issued));
}

/** Compare a submitted password to the configured one without leaking length or position via timing. */
export async function passwordMatches(secret: string, submitted: unknown): Promise<boolean> {
  if (!secret || typeof submitted !== "string") return false;
  // Hash both sides first so the compare is always over equal-length digests.
  const [a, b] = await Promise.all([sign(secret, "pw:" + secret), sign(secret, "pw:" + submitted)]);
  return timingSafeEqual(a, b);
}

export const COOKIE_MAX_AGE_SECONDS = Math.floor(MAX_AGE_MS / 1000);
