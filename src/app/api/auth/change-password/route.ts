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
// sign-in password (the Settings "Account security" card for OWNER/MANAGER).
// The current password must be verified first; on success:
//   1. the new hash + sessionsRevokedAt epoch are persisted ATOMICALLY — every
//      access token minted before the epoch is rejected by withAuth() on its
//      very next request (immediate session revocation on ALL other devices)
//   2. every refresh token is revoked with reason REVOKED_ALL (grace-proof:
//      no 30s multi-tab window to silently wait out)
//   3. THIS device receives a fresh token pair minted AFTER the epoch, so the
//      admin stays signed in while every other device is signed out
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

    // 1. Persist the new password hash AND the session-revocation epoch in one
    //    atomic write — the epoch kills every pre-existing access token on
    //    every OTHER device immediately (checked by withAuth on each request).
    await db.user.update({
      where: { id: user.id },
      data: {
        passwordHash: await hashPassword(newPassword),
        sessionsRevokedAt: new Date(),
      },
    });

    // 2. Kill every session on every device (all refresh tokens revoked —
    //    REVOKED_ALL is grace-proof, so no other device can silently recover
    //    through the multi-tab refresh window).
    await db.refreshToken.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: "REVOKED_ALL" },
    });

    // 3. Re-authenticate THIS device with a fresh token pair (minted AFTER the
    //    revocation epoch) so the current session survives while every other
    //    device is signed out.
    const accessToken = await signAccessToken(user);
    const refreshToken = await issueRefreshToken(user.id);

    await logAudit({
      actorEmail: user.email,
      actorName: user.name,
      action: "PASSWORD_CHANGED",
      targetType: "user",
      targetName: user.email,
      details:
        "Password updated by the account owner; all sessions on other devices revoked immediately (access tokens dead on next request, refresh tokens grace-proof).",
    });

    const res = NextResponse.json({ ok: true });
    setAuthCookies(res, accessToken, refreshToken);
    return res;
  } catch (err) {
    console.error("[change-password] failed", err);
    return jsonError("Failed to update the password. Please try again.", 500);
  }
});
