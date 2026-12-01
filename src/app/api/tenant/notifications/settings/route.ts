import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";

// PUT /api/tenant/notifications/settings — persist the caller's alert-chime
// preference ({ soundMuted: boolean }). Per USER (every workspace member can
// mute their own device, independent of the tenant-level alert thresholds in
// the workspace settings).
export const PUT = withAuth({ requireTenant: true }, async (req, ctx) => {
  try {
    const body = (await req.json().catch(() => null)) as { soundMuted?: boolean } | null;
    if (typeof body?.soundMuted !== "boolean") {
      return jsonError("soundMuted must be a boolean.", 400);
    }
    await db.user.update({
      where: { id: ctx.user.id },
      data: { soundMuted: body.soundMuted },
    });
    return NextResponse.json({ soundMuted: body.soundMuted });
  } catch (err) {
    console.error("[tenant/notifications/settings PUT] failed", err);
    return jsonError("Failed to update the sound preference.", 500);
  }
});
