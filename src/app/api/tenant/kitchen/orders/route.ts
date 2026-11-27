import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { toOrderDTO } from "@/lib/dto";
import type { OrderDTO } from "@/lib/types";

// GET /api/tenant/kitchen/orders — KDS feed: active orders (PENDING /
// PREPARING / READY) OLDEST first so the longest-waiting ticket leads.
export const GET = withAuth({ permission: "kitchen:read", requireTenant: true }, async (_req, ctx) => {
  try {
    const orders = await db.order.findMany({
      where: { tenantId: ctx.tenantId, status: { in: ["PENDING", "PREPARING", "READY"] } },
      orderBy: { createdAt: "asc" },
      take: 100,
      include: { table: true, invoice: true },
    });

    const data: OrderDTO[] = orders.map(toOrderDTO);
    return NextResponse.json({ orders: data });
  } catch (err) {
    console.error("[tenant/kitchen/orders GET] failed", err);
    return jsonError("Failed to load kitchen orders.", 500);
  }
});
