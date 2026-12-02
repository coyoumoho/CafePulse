import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { withAuth } from "@/lib/rbac";
import { ensureSeeded } from "@/lib/seed";
import type { AdminStats, Plan, RecentTenant, SignupPoint, TenantStatus } from "@/lib/types";

export const GET = withAuth({ permission: "admin:read" }, async (_req, _ctx) => {
  try {
    await ensureSeeded();

    const [tenants, totalUsers, ordersAgg, recentTenantRows, recentAudit, recentAlerts] = await Promise.all([
      db.tenant.findMany({ orderBy: { createdAt: "desc" } }),
      db.user.count(),
      db.order.aggregate({ where: { status: { not: "CANCELLED" } }, _sum: { total: true }, _count: true }),
      db.tenant.findMany({ orderBy: { createdAt: "desc" }, take: 6 }),
      db.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 5 }),
      // #54 — multi-channel immediate alerts dispatched in the last 24h
      db.adminAlert.count({ where: { createdAt: { gt: new Date(Date.now() - 24 * 60 * 60 * 1000) } } }),
    ]);

    const ownerUsers = await db.user.findMany({
      where: { role: "OWNER" },
      select: { tenantId: true, name: true, email: true },
    });
    const ownerByTenant = new Map(ownerUsers.map((u) => [u.tenantId, u]));

    const statusCount = (status: TenantStatus) => tenants.filter((t) => t.status === status).length;
    const planCount = (plan: Plan) => tenants.filter((t) => t.plan === plan).length;

    // 14-day signup series
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const signups: SignupPoint[] = [];
    for (let i = 13; i >= 0; i--) {
      const dayStart = new Date(todayStart.getTime() - i * 24 * 60 * 60 * 1000);
      const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
      signups.push({
        date: dayStart.toISOString().slice(0, 10),
        label: dayStart.toLocaleDateString("en-US", { day: "numeric", month: "short" }),
        count: tenants.filter((t) => t.createdAt >= dayStart && t.createdAt < dayEnd).length,
      });
    }

    const recentTenants: RecentTenant[] = recentTenantRows.map((t) => {
      const owner = ownerByTenant.get(t.id);
      return {
        id: t.id,
        name: t.name,
        status: t.status as TenantStatus,
        plan: t.plan as Plan,
        createdAt: t.createdAt.toISOString(),
        ownerName: owner?.name ?? "—",
        ownerEmail: owner?.email ?? "—",
      };
    });

    const stats: AdminStats = {
      totalTenants: tenants.length,
      activeTenants: statusCount("ACTIVE"),
      trialTenants: statusCount("TRIAL"),
      suspendedTenants: statusCount("SUSPENDED"),
      pendingTenants: statusCount("PENDING_VERIFICATION"),
      pendingAlerts: recentAlerts,
      totalUsers,
      totalOrders: ordersAgg._count,
      totalRevenue: Math.round((ordersAgg._sum.total ?? 0) * 100) / 100,
      signups,
      planDistribution: [
        { plan: "FREE", count: planCount("FREE") },
        { plan: "PRO", count: planCount("PRO") },
        { plan: "ENTERPRISE", count: planCount("ENTERPRISE") },
      ],
      recentTenants,
    };

    return NextResponse.json({ stats, recentAudit });
  } catch (err) {
    console.error("[admin/stats] failed", err);
    return NextResponse.json({ error: "Failed to load platform stats." }, { status: 500 });
  }
});
