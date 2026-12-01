import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  verifyPassword,
  signAccessToken,
  issueRefreshToken,
  setAuthCookies,
  toAuthUser,
  toTenantInfo,
  jsonError,
} from "@/lib/auth";
import { ensureSeeded } from "@/lib/seed";

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded();

    const body = (await req.json().catch(() => null)) as { email?: string; password?: string; adminPortal?: boolean } | null;
    const email = String(body?.email ?? "").toLowerCase().trim();
    const password = String(body?.password ?? "");
    const adminPortal = Boolean(body?.adminPortal);

    if (!email || !password) {
      return jsonError("Email and password are required.", 400);
    }

    const user = await db.user.findUnique({ where: { email }, include: { tenant: true } });
    if (!user || !user.isActive) {
      return jsonError("Invalid email or password.", 401);
    }
    const ok = await verifyPassword(password, user.passwordHash);
    if (!ok) {
      return jsonError("Invalid email or password.", 401);
    }
    if (adminPortal && user.role !== "SUPER_ADMIN") {
      return jsonError("This account does not have platform admin access.", 403);
    }
    // Phase 8 — loyalty member accounts (role CUSTOMER) never sign into the
    // staff app: their wallet lives in the QR menu with its own token type.
    if (user.role === "CUSTOMER") {
      return jsonError(
        "This is a café loyalty account — please sign in from the café's QR menu.",
        403
      );
    }

    const accessToken = await signAccessToken(user);
    const refreshToken = await issueRefreshToken(user.id);

    const res = NextResponse.json({
      user: toAuthUser(user),
      tenant: user.tenant ? toTenantInfo(user.tenant) : null,
    });
    setAuthCookies(res, accessToken, refreshToken);
    return res;
  } catch (err) {
    console.error("[login] failed", err);
    return jsonError("Sign-in failed. Please try again.", 500);
  }
}
