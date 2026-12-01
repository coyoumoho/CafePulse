import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { toNotificationDTO, runNotificationSweep } from "@/lib/notifications";

// /api/tenant/notifications — the persistent notification center API.
//
//   GET    the caller's notifications (newest first), unread count + their
//          sound preference. Evaluates the lazy time-based alert sweep
//          (idle tables + trial expiry) BEFORE listing, so polling clients
//          keep those alerts continuous.
//   DELETE clear every notification row addressed to the caller (read + unread).
//
// Open to every café workspace member (notifications target STAFF, MANAGER
// and OWNER); rows are strictly filtered by userId, so isolation is inherent.
// The per-user sound preference lives at /api/tenant/notifications/settings.

const MAX_LIST = 50;

export const GET = withAuth({ requireTenant: true }, async (_req, ctx) => {
  try {
    // Lazy sweep first: idle-table + trial-expiry alerts are time-based, and
    // every client polls this endpoint — no cron needed.
    await runNotificationSweep(ctx.tenantId);

    const [rows, unread, me] = await Promise.all([
      db.notification.findMany({
        where: { tenantId: ctx.tenantId, userId: ctx.user.id },
        orderBy: { createdAt: "desc" },
        take: MAX_LIST,
      }),
      db.notification.count({
        where: { tenantId: ctx.tenantId, userId: ctx.user.id, isRead: false },
      }),
      db.user.findUnique({ where: { id: ctx.user.id }, select: { soundMuted: true } }),
    ]);

    return NextResponse.json({
      notifications: rows.map(toNotificationDTO),
      unread,
      soundMuted: me?.soundMuted ?? false,
    });
  } catch (err) {
    console.error("[tenant/notifications GET] failed", err);
    return jsonError("Failed to load notifications.", 500);
  }
});

export const DELETE = withAuth({ requireTenant: true }, async (_req, ctx) => {
  try {
    const cleared = await db.notification.deleteMany({
      where: { tenantId: ctx.tenantId, userId: ctx.user.id },
    });
    return NextResponse.json({ cleared: cleared.count });
  } catch (err) {
    console.error("[tenant/notifications DELETE] failed", err);
    return jsonError("Failed to clear notifications.", 500);
  }
});
