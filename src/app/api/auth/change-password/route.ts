import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  verifyPassword,
  hashPassword,
  signAccessToken,
  issueRefreshToken,
  setAuthCookies,
  jsonError,
} from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";

// POST /api/auth/change-password — lets an authenticated user update their OWN
// sign-in password. The current password must be verified first; on success
// every refresh token for the account is revoked (immediate session
// revocation on ALL other devices) and a fresh session (access + refresh
// cookies) is issued to THIS device so the user stays signed in here.
export const POST = withAuth({}, async (req: NextRequest, ctx) => {
  try {
    const body = (await req.json().catch(() => null)) as {
      currentPassword?: string;
      newPassword?: string;
    } | null;

    const currentPassword = String(body?.currentPassword ?? "");
    const newPassword = String(body?.newPassword ?? "");

    if (!currentPassword || !newPassword) {
      return jsonError("Current password and new password are required.", 400);
    }
    if (newPassword.length < 8) {
      return jsonError("The new password must be at least 8 characters.", 400);
    }
    if (newPassword.length > 128) {
      return jsonError("The new password must be at most 128 characters.", 400);
    }
    if (newPassword === currentPassword) {
      return jsonError("The new password must be different from the current one.", 400);
    }

    const user = await db.user.findUnique({ where: { id: ctx.user.id } });
    if (!user || !user.isActive) {
      return jsonError("Account not found or deactivated.", 403);
    }

    const ok = await verifyPassword(currentPassword, user.passwordHash);
    if (!ok) {
      return jsonError("Your current password is incorrect.", 400);
    }

    // 1. Persist the new password hash.
    await db.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashPassword(newPassword) },
    });

    // 2. Kill every session on every device (all refresh tokens revoked).
    await db.refreshToken.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    // 3. Re-authenticate THIS device with a fresh token pair so the current
    //    session survives while every other device is signed out.
    const accessToken = await signAccessToken(user);
    const refreshToken = await issueRefreshToken(user.id);

    await logAudit({
      actorEmail: user.email,
      actorName: user.name,
      action: "PASSWORD_CHANGED",
      targetType: "user",
      targetName: user.email,
      details: "Password updated by the account owner; sessions on other devices revoked.",
    });

    const res = NextResponse.json({ ok: true });
    setAuthCookies(res, accessToken, refreshToken);
    return res;
  } catch (err) {
    console.error("[change-password] failed", err);
    return jsonError("Failed to update the password. Please try again.", 500);
  }
});
