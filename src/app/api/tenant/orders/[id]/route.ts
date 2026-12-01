import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { can } from "@/lib/permissions";
import { broadcast } from "@/lib/realtime";
import { notifyRoles } from "@/lib/notifications";
import { toOrderDTO } from "@/lib/dto";
import { closeSessionIfDrained } from "@/lib/table-session";
import { ORDER_STATUSES, PAYMENT_METHODS, type OrderDTO } from "@/lib/types";

/** Loads an order (with table + invoice) owned by this tenant, or null. */
async function loadOwnedOrder(id: string, tenantId: string) {
  const order = await db.order.findUnique({ where: { id }, include: { table: true, invoice: true } });
  if (!order || order.tenantId !== tenantId) return null;
  return order;
}

// PATCH /api/tenant/orders/[id]
//   { status: "PREPARING" | ... }  advance/transition the ticket
//   { action: "settle" }           mark COMPLETED + PAID (+paidAt, invoice PAID)
// Both branches broadcast "order:updated" to the tenant room and return the
// fresh order DTO.
export const PATCH = withAuth<{ id: string }>(
  { permission: "orders:status", requireTenant: true },
  async (req, ctx, route) => {
    const { id } = await route.params;
    const order = await loadOwnedOrder(id, ctx.tenantId);
    if (!order) return jsonError("Order not found.", 404);

    try {
      const body = (await req.json().catch(() => null)) as {
        status?: string;
        action?: string;
        paymentMethod?: string;
      } | null;
      const action = String(body?.action ?? "");

      if (action === "settle") {
        // Settling requires the stricter orders:settle privilege on top of
        // the route-level orders:status gate (same roles today, but the
        // matrix may diverge — enforce both).
        if (!can(ctx.user.role, "orders:settle")) {
          return jsonError("Access denied: settling orders requires owner or manager privileges.", 403);
        }

        if (order.paymentStatus === "PAID") {
          // Idempotent: settling an already-settled order returns it as-is.
          return NextResponse.json({ order: toOrderDTO(order) });
        }

        // Payment method is captured at settlement (defaults to CASH).
        let paymentMethod = "CASH";
        if (body?.paymentMethod !== undefined && body?.paymentMethod !== null) {
          const method = String(body.paymentMethod);
          if (!PAYMENT_METHODS.includes(method as (typeof PAYMENT_METHODS)[number])) {
            return jsonError("Invalid payment method.", 400);
          }
          paymentMethod = method;
        }

        await db.order.update({
          where: { id },
          data: {
            status: "COMPLETED",
            paymentStatus: "PAID",
            paidAt: new Date(),
            paymentMethod,
          },
        });
        await db.invoice.updateMany({ where: { orderId: id }, data: { status: "PAID" } });

        // If that was the table's last unpaid order (and no shared cart is
        // pending), close the sitting so the next guests start clean.
        if (order.tableId) {
          await closeSessionIfDrained(order.tableId);
        }
      } else if (action) {
        return jsonError("Unknown action. Use { status } or { action: \"settle\" }.", 400);
      } else {
        const status = String(body?.status ?? "");
        if (!ORDER_STATUSES.includes(status as (typeof ORDER_STATUSES)[number])) {
          return jsonError("Invalid order status.", 400);
        }
        await db.order.update({ where: { id }, data: { status } });
      }

      const fresh = await loadOwnedOrder(id, ctx.tenantId);
      if (!fresh) return jsonError("Order not found.", 404);

      const dto: OrderDTO = toOrderDTO(fresh);
      await broadcast(`tenant:${ctx.tenantId}`, "order:updated", { order: dto });

      // Phase 6 — role-based notification fan-out on the two statuses that
      // need a floor reaction: READY (waiters serve the table immediately) and
      // CANCELLED. The actor never gets notified about their own action.
      const tableLabel: Record<string, string | number> =
        dto.tableNumber !== null ? { table: dto.tableNumber } : {};
      if (dto.status === "READY") {
        await notifyRoles(ctx.tenantId, ["STAFF", "MANAGER"], {
          type: "ORDER_READY",
          title: `Order #${dto.orderNumber} is ready`,
          message: `Order #${dto.orderNumber} for table ${dto.tableNumber} is ready — serve it now.`,
          link: "dashboard/orders",
          entityId: dto.id,
          excludeUserId: ctx.user.id,
          payload: { number: dto.orderNumber, ...tableLabel },
        });
      } else if (dto.status === "CANCELLED") {
        await notifyRoles(ctx.tenantId, ["STAFF", "MANAGER"], {
          type: "ORDER_CANCELLED",
          title: `Order #${dto.orderNumber} cancelled`,
          message: `Order #${dto.orderNumber} was cancelled.`,
          link: "dashboard/orders",
          entityId: dto.id,
          excludeUserId: ctx.user.id,
          payload: { number: dto.orderNumber, ...tableLabel },
        });
      }

      return NextResponse.json({ order: dto });
    } catch (err) {
      console.error("[tenant/orders PATCH] failed", err);
      return jsonError("Failed to update order.", 500);
    }
  }
);
