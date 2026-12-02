import { NextRequest, NextResponse } from "next/server";
import { clearAuthCookies, revokeRefreshToken } from "@/lib/auth";
import { REFRESH_COOKIE } from "@/lib/auth";

export async function POST(req: NextRequest) {
  const raw = req.cookies.get(REFRESH_COOKIE)?.value;
  if (raw) {
    await revokeRefreshToken(raw).catch((err) => console.error("[logout] refresh revoke failed", err));
  }
  const res = NextResponse.json({ ok: true });
  clearAuthCookies(res);
  return res;
}
