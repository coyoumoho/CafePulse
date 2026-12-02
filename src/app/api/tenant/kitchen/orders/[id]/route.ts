import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { broadcast } from "@/lib/realtime";
import { notifyRoles } from "@/lib/notifications";
import { toOrderDTO } from "@/lib/dto";
import type { OrderDTO } from "@/lib/types";

/** Statuses the kitchen is allowed to advance a ticket to. */
const KITCHEN_TRANSITIONS = ["PREPARING", "READY", "COMPLETED"] as const;

// PATCH /api/tenant/kitchen/orders/[id] — advance a ticket from the KDS
// (Start → PREPARING, Ready → READY, Done → COMPLETED) and broadcast the
// update to the tenant room.
export const PATCH = withAuth<{ id: string }>(
  { permission: "kitchen:update", requireTenant: true },
  async (req, ctx, route) => {
    const { id } = await route.params;
    const order = await db.order.findUnique({ where: { id } });
    if (!order || order.tenantId !== ctx.tenantId) {
      return jsonError("Order not found.", 404);
    }

    try {
      const body = (await req.json().catch(() => null)) as { status?: string } | null;
      const status = String(body?.status ?? "");
      if (!(KITCHEN_TRANSITIONS as readonly string[]).includes(status)) {
        return jsonError("Kitchen status must be PREPARING, READY or COMPLETED.", 400);
      }

      const updated = await db.order.update({
        where: { id },
        data: { status },
        include: { table: true, invoice: true },
      });

      const dto: OrderDTO = toOrderDTO(updated);
      await broadcast(`tenant:${ctx.tenantId}`, "order:updated", { order: dto });

      // Phase 6 — the kitchen flipped the ticket to READY: alert the waiters
      // (and managers) to serve the table immediately. The kitchen user who
      // advanced the ticket is never notified about their own action.
      if (status === "READY") {
        await notifyRoles(ctx.tenantId, ["STAFF", "MANAGER"], {
          type: "ORDER_READY",
          title: `Order #${dto.orderNumber} is ready`,
          message: `Order #${dto.orderNumber} for table ${dto.tableNumber} is ready — serve it now.`,
          link: "dashboard/orders",
          entityId: dto.id,
          excludeUserId: ctx.user.id,
          payload: {
            number: dto.orderNumber,
            ...(dto.tableNumber !== null ? { table: dto.tableNumber } : {}),
          },
        });
      }

      return NextResponse.json({ order: dto });
    } catch (err) {
      console.error("[tenant/kitchen/orders PATCH] failed", err);
      return jsonError("Failed to update kitchen order.", 500);
    }
  }
);
