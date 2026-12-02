import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { withAuth } from "@/lib/rbac";
import { round2 } from "@/lib/dto";
import type { TipSummaryRow, TipWaiterPick, TipsSummaryResponse, UserRole } from "@/lib/types";

// GET /api/tenant/tips — #55 waiter tips oversight.
//
// Two payloads in one cheap response:
//   waiters — every ACTIVE OWNER/MANAGER/STAFF member of the workspace (the
//             picks for attributing a tip in the settle dialog)
//   tips    — per-waiter tip totals aggregated over the recorded sittings
//             (today + last 7 days), for the staff manager oversight table
//             and each waiter's personal "my tips" card
//
// Accessible to every workspace member (orders:read = OWNER/MANAGER/STAFF):
// tips are floor-level operational data, and each waiter sees their own row.
// Tips themselves are recorded exclusively through the settle endpoint
// (POST /api/tenant/tables/[id]/settle) so they stay atomic with the bill.
export const GET = withAuth({ permission: "orders:read", requireTenant: true }, async (_req, ctx) => {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  const [staff, tippedSessions] = await Promise.all([
    db.user.findMany({
      where: { tenantId: ctx.tenantId, role: { not: "CUSTOMER" }, isActive: true },
      select: { id: true, name: true, role: true },
      orderBy: [{ role: "asc" }, { name: "asc" }],
    }),
    db.tableSession.findMany({
      where: { tenantId: ctx.tenantId, tipAmount: { gt: 0 }, closedAt: { gte: weekAgo } },
      select: { tipAmount: true, tipToUserId: true, tipToUserName: true, closedAt: true },
      orderBy: { closedAt: "desc" },
    }),
  ]);

  // Aggregate per waiter — the durable name snapshot wins (it survives
  // staff renames/deactivations); the active staff list is the fallback.
  const byWaiter = new Map<string, TipSummaryRow>();
  for (const sitting of tippedSessions) {
    const userId = sitting.tipToUserId ?? "";
    const name = sitting.tipToUserName ?? staff.find((s) => s.id === userId)?.name ?? "?";
    let row = byWaiter.get(userId);
    if (!row) {
      row = { userId, name, today: 0, week: 0, sittings: 0 };
      byWaiter.set(userId, row);
    }
    row.week = round2(row.week + sitting.tipAmount);
    row.sittings += 1;
    if (sitting.closedAt >= startOfToday) {
      row.today = round2(row.today + sitting.tipAmount);
    }
  }

  const payload: TipsSummaryResponse = {
    waiters: staff.map((s) => ({ id: s.id, name: s.name, role: s.role as UserRole })),
    tips: Array.from(byWaiter.values()).sort((a, b) => b.today - a.today || b.week - a.week),
  };
  return NextResponse.json(payload);
});
