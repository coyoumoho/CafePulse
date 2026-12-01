import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";

// POST /api/tenant/notifications/read — mark notifications as read.
//
//   { ids: string[] }  mark the given rows read (the caller's own rows only —
//                      rows of other workspace members are silently ignored)
//   { all: true }       mark every unread row of the caller read
//
// Open to every café workspace member (same access as the notification list).

export const POST = withAuth({ requireTenant: true }, async (req, ctx) => {
  try {
    const body = (await req.json().catch(() => null)) as { ids?: unknown; all?: boolean } | null;

    if (body?.all === true) {
      const updated = await db.notification.updateMany({
        where: { tenantId: ctx.tenantId, userId: ctx.user.id, isRead: false },
        data: { isRead: true },
      });
      return NextResponse.json({ read: updated.count });
    }

    const ids = Array.isArray(body?.ids)
      ? body!.ids.filter((id): id is string => typeof id === "string" && id.length > 0).slice(0, 100)
      : [];
    if (ids.length === 0) {
      return jsonError('Provide ids: string[] or { all: true }.', 400);
    }

    const updated = await db.notification.updateMany({
      where: { tenantId: ctx.tenantId, userId: ctx.user.id, id: { in: ids } },
      data: { isRead: true },
    });
    return NextResponse.json({ read: updated.count });
  } catch (err) {
    console.error("[tenant/notifications/read POST] failed", err);
    return jsonError("Failed to mark notifications read.", 500);
  }
});
