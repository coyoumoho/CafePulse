import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { broadcast } from "@/lib/realtime";
import { logAudit } from "@/lib/audit";
import { toOrderDTO } from "@/lib/dto";
import { settleTableBill } from "@/lib/table-session";
import { PAYMENT_METHODS } from "@/lib/types";

// POST /api/tenant/tables/[id]/settle — settle the table's WHOLE bill in one
// atomic transaction: every unpaid, non-cancelled order of the sitting
// becomes COMPLETED + PAID (payment method captured), their invoices flip to
// PAID, the table session closes and the shared cart clears.
//
// The response carries the bill EXACTLY as it was settled — computed live
// from the database right before the transaction — so the printed PAID
// receipt is an accurate, itemized breakdown of that table's orders.
//
//   400 nothing to settle / invalid payment method
//   404 unknown table
//   200 SettleTableResult
export const POST = withAuth<{ id: string }>(
  { permission: "orders:settle", requireTenant: true },
  async (req, ctx, route) => {
    try {
      const { id } = await route.params;

      let paymentMethod = "CASH";
      const body = (await req.json().catch(() => null)) as { paymentMethod?: string } | null;
      if (body?.paymentMethod !== undefined && body?.paymentMethod !== null) {
        const method = String(body.paymentMethod);
        if (!PAYMENT_METHODS.includes(method as (typeof PAYMENT_METHODS)[number])) {
          return jsonError("Invalid payment method.", 400);
        }
        paymentMethod = method;
      }

      const outcome = await settleTableBill(id, ctx.tenantId, paymentMethod);
      if (!outcome.ok) {
        return jsonError("Table not found.", 404);
      }

      // Phase 8 — settlement accrual audit entry (financial reconciliation).
      if (outcome.loyaltyAccrual) {
        await logAudit({
          actorEmail: ctx.user.email,
          actorName: ctx.user.name,
          action: "LOYALTY_ACCRUED",
          targetType: "loyalty",
          targetName: `${outcome.loyaltyAccrual.memberName} · ${ctx.tenant.name}`,
          details: JSON.stringify({
            tenantId: ctx.tenantId,
            memberId: outcome.loyaltyAccrual.memberId,
            points: outcome.loyaltyAccrual.points,
            tier: outcome.loyaltyAccrual.tier,
            tableNumber: outcome.bill.table.number,
            settledOrders: outcome.settledOrders,
            billTotal: outcome.bill.totals.total,
          }),
        });
      }

      // Realtime: every kitchen display + orders view drops the settled
      // tickets, and the tables view sees the sitting close.
      const settledIds = outcome.bill.orders.map((o) => o.id);
      if (settledIds.length > 0) {
        const freshOrders = await db.order.findMany({
          where: { id: { in: settledIds } },
          include: { table: true, invoice: true },
        });
        for (const order of freshOrders) {
          await broadcast(`tenant:${ctx.tenantId}`, "order:updated", {
            order: toOrderDTO(order),
          });
        }
      }
      await broadcast(`tenant:${ctx.tenantId}`, "session:settled", {
        tableId: outcome.bill.table.id,
        tableNumber: outcome.bill.table.number,
        settledOrders: outcome.settledOrders,
      });

      return NextResponse.json({
        table: outcome.bill.table,
        settledOrders: outcome.settledOrders,
        paymentMethod,
        closedAt: outcome.closedAt.toISOString(),
        // Phase 8 — points accrued to the checked-in loyalty member.
        loyaltyAccrual: outcome.loyaltyAccrual,
        // The settled bill is the PRINT payload — the shared cart is cleared
        // by the settlement, so it is stripped (never printed as "pending").
        bill: { ...outcome.bill, cart: [], paymentMethod },
      });
    } catch (err) {
      console.error("[tenant/tables/settle POST] failed", err);
      return jsonError("Failed to settle the table.", 500);
    }
  }
);
