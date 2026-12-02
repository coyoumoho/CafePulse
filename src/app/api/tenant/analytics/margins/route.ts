import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { round2 } from "@/lib/dto";
import { buildSalesMatcher, orderLines, resolveRange } from "@/lib/analytics";
import type { MarginCategoryRow, MarginItemRow, MarginsInsight } from "@/lib/types";

// GET /api/tenant/analytics/margins?from=YYYY-MM-DD&to=YYYY-MM-DD
// Per-item and per-category profitability (MarginsInsight). OWNER/MANAGER
// only (analytics:read); menu, recipe and order data are all tenant-scoped.
export const GET = withAuth(
  { permission: "analytics:read", requireTenant: true },
  async (req, ctx) => {
    try {
      const range = resolveRange(new URL(req.url).searchParams);
      if (!range) return jsonError("Invalid date range.", 400);

      const tenant = await db.tenant.findUnique({ where: { id: ctx.tenantId } });
      if (!tenant) return jsonError("Café not found.", 404);

      const [orders, matcher] = await Promise.all([
        db.order.findMany({
          where: { tenantId: ctx.tenantId, createdAt: { gte: range.from, lte: range.to } },
        }),
        buildSalesMatcher(ctx.tenantId),
      ]);

      // Sales attribution: snapshot lines matched to current menu items by
      // menuItemId (Phase 3+) or by name (legacy snapshots).
      const salesByItem = new Map<string, { qty: number; revenue: number }>();
      for (const line of orderLines(orders)) {
        const item = matcher.match(line);
        if (!item) continue;
        const current = salesByItem.get(item.id) ?? { qty: 0, revenue: 0 };
        current.qty += line.qty;
        current.revenue += line.qty * line.price;
        salesByItem.set(item.id, current);
      }

      const items: MarginItemRow[] = matcher.items
        .map((item) => {
          const cost = item.costPerServing; // recipe cost, else unitCost ?? 0
          const margin = round2(item.price - cost);
          const sales = salesByItem.get(item.id) ?? { qty: 0, revenue: 0 };
          return {
            id: item.id,
            name: item.name,
            nameAr: item.nameAr,
            nameFr: item.nameFr,
            categoryName: item.categoryName,
            price: item.price,
            cost: round2(cost),
            margin,
            marginPct: item.price > 0 ? round2((margin / item.price) * 100) : 0,
            costConfigured: item.costConfigured,
            qtySold: sales.qty,
            revenue: round2(sales.revenue),
            profit: round2(sales.qty * margin),
          };
        })
        .sort((a, b) => b.profit - a.profit);

      // Category rollup over ALL menu items (sales or not); uncategorized
      // items are grouped under "Uncategorized" (id null).
      const catAgg = new Map<string, MarginCategoryRow>();
      for (const item of matcher.items) {
        const key = item.categoryId ?? "__uncategorized";
        const sales = salesByItem.get(item.id) ?? { qty: 0, revenue: 0 };
        const cost = item.costPerServing;
        const margin = item.price - cost;
        let bucket = catAgg.get(key);
        if (!bucket) {
          bucket = {
            id: item.categoryId,
            name: item.categoryName ?? "Uncategorized",
            nameAr: item.categoryNameAr,
            nameFr: item.categoryNameFr,
            itemCount: 0,
            qtySold: 0,
            revenue: 0,
            cost: 0,
            profit: 0,
            avgMarginPct: 0,
          };
          catAgg.set(key, bucket);
        }
        bucket.itemCount += 1;
        bucket.qtySold += sales.qty;
        bucket.revenue += sales.revenue;
        bucket.cost += sales.qty * cost;
        bucket.profit += sales.qty * margin;
      }
      const categories: MarginCategoryRow[] = [...catAgg.values()]
        .map((row) => ({
          ...row,
          revenue: round2(row.revenue),
          cost: round2(row.cost),
          profit: round2(row.profit),
          avgMarginPct: row.revenue > 0 ? round2((row.profit / row.revenue) * 100) : 0,
        }))
        .sort((a, b) => b.revenue - a.revenue);

      const totalRevenue = items.reduce((s, i) => s + i.revenue, 0);
      const totalCost = items.reduce((s, i) => s + i.qtySold * i.cost, 0);
      const totalProfit = items.reduce((s, i) => s + i.profit, 0);

      const insight: MarginsInsight = {
        range: { from: range.fromStr, to: range.toStr },
        currency: tenant.currency,
        summary: {
          totalRevenue: round2(totalRevenue),
          totalCost: round2(totalCost),
          totalProfit: round2(totalProfit),
          avgMarginPct: totalRevenue > 0 ? round2((totalProfit / totalRevenue) * 100) : 0,
          lossItems: items.filter((i) => i.margin < 0).length,
          unconfiguredItems: items.filter((i) => !i.costConfigured).length,
        },
        items,
        categories,
      };

      return NextResponse.json(insight);
    } catch (err) {
      console.error("[tenant/analytics/margins] failed", err);
      return jsonError("Failed to load margin insights.", 500);
    }
  }
);
