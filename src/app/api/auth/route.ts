import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { COOKIE_NAME, COOKIE_MAX_AGE_SECONDS, issueToken, passwordMatches } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * 2026-11-29. This used to be:
 *
 *     if (!expected || password === expected) { ...set cookie to `expected`... }
 *
 * which accepted ANY password when DASHBOARD_PASSWORD was unset, and stored the password itself as
 * the session cookie with no `secure` flag. It now fails closed, compares in constant time, and
 * issues a signed expiring token instead.
 */
export async function POST(req: NextRequest) {
  const secret = process.env.DASHBOARD_PASSWORD || "";
  if (!secret) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "DASHBOARD_PASSWORD is not configured on the server, so there is no password to check. " +
          "Refusing to grant access rather than letting anyone in.",
      },
      { status: 503 }
    );
  }

  let submitted: unknown = null;
  try {
    submitted = (await req.json())?.password;
  } catch {
    return NextResponse.json({ ok: false, error: "body is not valid JSON" }, { status: 400 });
  }

  if (!(await passwordMatches(secret, submitted))) {
    // A small fixed delay blunts rapid online guessing. It is not a substitute for rate limiting at
    // the edge, which is the right place for it.
    await new Promise((r) => setTimeout(r, 400));
    return NextResponse.json({ ok: false, error: "Invalid password" }, { status: 401 });
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE_NAME, await issueToken(secret), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    // Set over HTTPS (which is how this is actually served, behind Vercel or the tunnel) but not on
    // plain-HTTP localhost, where a secure cookie would simply be dropped and nobody could log in.
    secure: req.nextUrl.protocol === "https:",
    maxAge: COOKIE_MAX_AGE_SECONDS,
  });
  // Clear the old scheme's cookie, which held the password in cleartext.
  res.cookies.set("dashboard_auth", "", { path: "/", maxAge: 0 });
  return res;
}
