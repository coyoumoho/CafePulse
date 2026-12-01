import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { withAuth } from "@/lib/rbac";
import { toOrderDTO } from "@/lib/dto";
import type { DayPoint, OrderItemSnapshot, TenantOverview, TopItem } from "@/lib/types";

function startOfDay(d: Date): Date {
  const copy = new Date(d);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

export const GET = withAuth(
  { permission: "overview:read", requireTenant: true },
  async (_req, ctx) => {
    try {
      const tenantId = ctx.tenantId;
      const todayStart = startOfDay(new Date());
      const weekStart = new Date(todayStart.getTime() - 6 * 24 * 60 * 60 * 1000);

      const [weekOrders, allOrdersAgg, menuCount, staffCount, recent, wasteAgg] = await Promise.all([
        db.order.findMany({ where: { tenantId, createdAt: { gte: weekStart } }, orderBy: { createdAt: "desc" } }),
        db.order.aggregate({
          where: { tenantId, status: { not: "CANCELLED" } },
          _sum: { total: true },
          _count: true,
        }),
        db.menuItem.count({ where: { tenantId } }),
        db.user.count({ where: { tenantId, isActive: true, role: { not: "CUSTOMER" } } }),
        db.order.findMany({
          where: { tenantId },
          orderBy: { createdAt: "desc" },
          take: 8,
          include: { table: true, invoice: true },
        }),
        // Phase 5 — kitchen waste over the same 7-day window.
        db.wasteLog.aggregate({
          where: { tenantId, createdAt: { gte: weekStart } },
          _sum: { estimatedCost: true, servings: true },
        }),
      ]);

      // 7-day series (oldest -> newest)
      const series: DayPoint[] = [];
      for (let i = 6; i >= 0; i--) {
        const dayStart = new Date(todayStart.getTime() - i * 24 * 60 * 60 * 1000);
        const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
        const dayOrders = weekOrders.filter((o) => o.createdAt >= dayStart && o.createdAt < dayEnd);
        const revenue = dayOrders
          .filter((o) => o.status !== "CANCELLED")
          .reduce((sum, o) => sum + o.total, 0);
        series.push({
          date: dayStart.toISOString().slice(0, 10),
          label: dayStart.toLocaleDateString("en-US", { weekday: "short" }),
          revenue: Math.round(revenue * 100) / 100,
          orders: dayOrders.length,
        });
      }

      // Top sellers over the last 7 days
      const itemAgg = new Map<string, TopItem>();
      for (const order of weekOrders) {
        if (order.status === "CANCELLED") continue;
        let items: OrderItemSnapshot[] = [];
        try {
          items = JSON.parse(order.itemsJson) as OrderItemSnapshot[];
        } catch {
          continue;
        }
        for (const item of items) {
          const current = itemAgg.get(item.name) ?? { name: item.name, qty: 0, revenue: 0 };
          current.qty += item.qty;
          current.revenue += item.qty * item.price;
          itemAgg.set(item.name, current);
        }
      }
      const topItems = [...itemAgg.values()]
        .map((t) => ({ ...t, revenue: Math.round(t.revenue * 100) / 100 }))
        .sort((a, b) => b.qty - a.qty)
        .slice(0, 5);

      const overview: TenantOverview = {
        todayRevenue: Math.round(
          weekOrders
            .filter((o) => o.createdAt >= todayStart && o.status !== "CANCELLED")
            .reduce((s, o) => s + o.total, 0) * 100
        ) / 100,
        todayOrders: weekOrders.filter((o) => o.createdAt >= todayStart).length,
        totalRevenue: Math.round((allOrdersAgg._sum.total ?? 0) * 100) / 100,
        totalOrders: allOrdersAgg._count,
        menuCount,
        staffCount,
        weekSeries: series,
        topItems,
        recentOrders: recent.map(toOrderDTO),
        waste7d: {
          cost: Math.round((wasteAgg._sum.estimatedCost ?? 0) * 100) / 100,
          servings: Math.round((wasteAgg._sum.servings ?? 0) * 10) / 10,
        },
      };

      return NextResponse.json(overview);
    } catch (err) {
      console.error("[tenant/overview] failed", err);
      return NextResponse.json({ error: "Failed to load dashboard overview." }, { status: 500 });
    }
  }
);
