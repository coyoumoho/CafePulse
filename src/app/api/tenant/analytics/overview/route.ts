import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { round2 } from "@/lib/dto";
import {
  buildSalesMatcher,
  categoryRevenueFromOrders,
  listDays,
  orderLines,
  paymentTotalsFromOrders,
  resolveRange,
  taxPortionOf,
  topItemsFromOrders,
} from "@/lib/analytics";
import type { AnalyticsHourPoint, AnalyticsOverview, DayPoint } from "@/lib/types";

// GET /api/tenant/analytics/overview?from=YYYY-MM-DD&to=YYYY-MM-DD
// KPIs + chart series for the analytics dashboard. OWNER/MANAGER only
// (analytics:read); every query is scoped to the caller's tenant.
export const GET = withAuth(
  { permission: "analytics:read", requireTenant: true },
  async (req, ctx) => {
    try {
      const range = resolveRange(new URL(req.url).searchParams);
      if (!range) return jsonError("Invalid date range.", 400);

      const tenant = await db.tenant.findUnique({ where: { id: ctx.tenantId } });
      if (!tenant) return jsonError("Café not found.", 404);

      const [orders, matcher, activeOrders, ingredients] = await Promise.all([
        db.order.findMany({
          where: { tenantId: ctx.tenantId, createdAt: { gte: range.from, lte: range.to } },
        }),
        buildSalesMatcher(ctx.tenantId),
        // Live tickets: not range-bound.
        db.order.count({
          where: { tenantId: ctx.tenantId, status: { in: ["PENDING", "PREPARING", "READY"] } },
        }),
        db.ingredient.findMany({
          where: { tenantId: ctx.tenantId },
          select: { stockQty: true, lowStockAt: true },
        }),
      ]);

      const live = orders.filter((o) => o.status !== "CANCELLED");
      const gross = live.reduce((s, o) => s + o.total, 0);
      const tax = live.reduce((s, o) => s + taxPortionOf(o.total, tenant.taxRate), 0);

      // COGS: qty x cost-per-serving of the matched current menu item;
      // lines that no longer match any item contribute 0.
      const cogs = orderLines(orders).reduce(
        (sum, line) => sum + line.qty * (matcher.match(line)?.costPerServing ?? 0),
        0
      );

      const revenueSeries: DayPoint[] = listDays(range.fromStr, range.toStr).map((day) => {
        const dayOrders = live.filter((o) => o.createdAt >= day.start && o.createdAt < day.end);
        return {
          date: day.date,
          label: day.label,
          revenue: round2(dayOrders.reduce((s, o) => s + o.total, 0)),
          orders: dayOrders.length,
        };
      });

      const hourly: AnalyticsHourPoint[] = Array.from({ length: 24 }, (_, hour) => ({
        hour,
        orders: 0,
        revenue: 0,
      }));
      for (const order of live) {
        hourly[order.createdAt.getHours()].orders += 1;
        hourly[order.createdAt.getHours()].revenue += order.total;
      }
      for (const point of hourly) point.revenue = round2(point.revenue);

      const overview: AnalyticsOverview = {
        range: { from: range.fromStr, to: range.toStr },
        currency: tenant.currency,
        kpis: {
          grossRevenue: round2(gross),
          netRevenue: round2(gross - tax),
          taxCollected: round2(tax),
          totalOrders: live.length,
          avgOrderValue: live.length ? round2(gross / live.length) : 0,
          activeOrders,
          cogs: round2(cogs),
          netProfit: round2(gross - tax - cogs),
          lowStockCount: ingredients.filter((i) => i.stockQty <= i.lowStockAt).length,
        },
        revenueSeries,
        hourly,
        topItems: topItemsFromOrders(orders, 8),
        categoryRevenue: categoryRevenueFromOrders(orders, matcher),
        paymentTotals: paymentTotalsFromOrders(orders),
      };

      return NextResponse.json(overview);
    } catch (err) {
      console.error("[tenant/analytics/overview] failed", err);
      return jsonError("Failed to load analytics overview.", 500);
    }
  }
);
