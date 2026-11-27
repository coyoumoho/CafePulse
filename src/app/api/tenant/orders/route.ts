import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { toOrderDTO } from "@/lib/dto";
import { ORDER_STATUSES, type OrderDTO } from "@/lib/types";

/** Statuses that mean an order is still in flight on the floor/kitchen. */
const ACTIVE_ORDER_STATUSES = ["PENDING", "PREPARING", "READY"];

// GET /api/tenant/orders — OrderDTO[] newest first (limit 100) with table
// info, payment status and invoice number.
//   ?status=COMPLETED  filter by a single order status
//   ?active=1          only PENDING/PREPARING/READY orders
export const GET = withAuth({ permission: "orders:read", requireTenant: true }, async (req, ctx) => {
  try {
    const { searchParams } = new URL(req.url);
    const statusParam = searchParams.get("status") ?? "";
    const activeParam = searchParams.get("active");

    const where: { tenantId: string; status?: { in: string[] } } = { tenantId: ctx.tenantId };

    if (statusParam) {
      if (!ORDER_STATUSES.includes(statusParam as (typeof ORDER_STATUSES)[number])) {
        return jsonError("Invalid order status filter.", 400);
      }
      where.status = { in: [statusParam] };
    } else if (activeParam === "1" || activeParam === "true") {
      where.status = { in: ACTIVE_ORDER_STATUSES };
    }

    const orders = await db.order.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { table: true, invoice: true },
    });

    const data: OrderDTO[] = orders.map(toOrderDTO);
    return NextResponse.json({ orders: data });
  } catch (err) {
    console.error("[tenant/orders GET] failed", err);
    return jsonError("Failed to load orders.", 500);
  }
});
