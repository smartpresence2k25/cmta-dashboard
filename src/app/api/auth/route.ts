import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

export async function POST(req: NextRequest) {
  const { password } = await req.json();
  const expected = process.env.DASHBOARD_PASSWORD || "";

  if (!expected || password === expected) {
    const res = NextResponse.json({ ok: true });
    res.cookies.set("dashboard_auth", expected || "local", {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });
    return res;
  }

  return NextResponse.json({ ok: false, error: "Invalid password" }, { status: 401 });
}
