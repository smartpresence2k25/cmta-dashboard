import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { COOKIE_NAME, verifyToken } from "@/lib/session";

/**
 * 2026-11-29. This used to do:
 *
 *     const password = process.env.DASHBOARD_PASSWORD;
 *     if (!password) return NextResponse.next();          // <-- fails OPEN
 *     if (authCookie === password) { ... }                // <-- cookie IS the password
 *
 * so a deploy that forgot DASHBOARD_PASSWORD was a fully public dashboard with write access to the
 * trading bots, and the session cookie was the password in cleartext. Both are fixed: the cookie is
 * a signed, expiring token (see lib/session.ts) and a missing secret now fails CLOSED.
 */
export async function middleware(req: NextRequest) {
  const secret = process.env.DASHBOARD_PASSWORD;
  const isLoginPage = req.nextUrl.pathname === "/login";
  const isAuthApi = req.nextUrl.pathname.startsWith("/api/auth");

  // Fail closed. An unconfigured instance serves nothing but an explanation.
  if (!secret) {
    if (req.nextUrl.pathname === "/unconfigured") return NextResponse.next();
    return new NextResponse(
      "DASHBOARD_PASSWORD is not set, so this dashboard is refusing to serve.\n\n" +
        "It controls live trading bots. An earlier version allowed access when the variable was " +
        "missing, which made a forgotten env var a public control panel. Set DASHBOARD_PASSWORD in " +
        "the hosting environment and redeploy.\n",
      { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } }
    );
  }

  if (await verifyToken(secret, req.cookies.get(COOKIE_NAME)?.value)) {
    if (isLoginPage) return NextResponse.redirect(new URL("/", req.url));
    return NextResponse.next();
  }

  if (!isLoginPage && !isAuthApi) {
    return NextResponse.redirect(new URL("/login", req.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
