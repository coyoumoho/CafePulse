import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  REFRESH_COOKIE,
  rotateRefreshToken,
  signAccessToken,
  setAuthCookies,
  clearAuthCookies,
  toAuthUser,
  toTenantInfo,
  jsonError,
} from "@/lib/auth";
import { ensureSeeded } from "@/lib/seed";

/**
 * Silent session refresh. Rotates the refresh token (30-day sliding window) and
 * mints a fresh access token. This is what keeps users logged in persistently
 * across browser restarts and long-lived tabs.
 */
export async function POST(req: NextRequest) {
  try {
    await ensureSeeded();

    const raw = req.cookies.get(REFRESH_COOKIE)?.value;
    if (!raw) {
      const res = jsonError("No active session.", 401);
      clearAuthCookies(res);
      return res;
    }

    const rotated = await rotateRefreshToken(raw);
    if (!rotated) {
      const res = jsonError("Session expired. Please sign in again.", 401);
      clearAuthCookies(res);
      return res;
    }

    const user = await db.user.findUnique({ where: { id: rotated.userId }, include: { tenant: true } });
    if (!user || !user.isActive) {
      const res = jsonError("Session is no longer valid.", 401);
      clearAuthCookies(res);
      return res;
    }

    const accessToken = await signAccessToken(user);
    const res = NextResponse.json({
      user: toAuthUser(user),
      tenant: user.tenant ? toTenantInfo(user.tenant) : null,
    });
    setAuthCookies(res, accessToken, rotated.newRaw);
    return res;
  } catch (err) {
    console.error("[refresh] failed", err);
    const res = jsonError("Session refresh failed.", 500);
    clearAuthCookies(res);
    return res;
  }
}
