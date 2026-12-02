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
// #55 — TIP HANDLING: an optional `tipAmount` + `tipToUserId` records the
// sitting's tip, attributed to the waiter who served it (validated as an
// active OWNER/MANAGER/STAFF member of this workspace) atomically with the
// settlement. The tip rides the closed session row and is echoed back (and
// printed on the PAID receipt).
//
// The response carries the bill EXACTLY as it was settled — computed live
// from the database right before the transaction — so the printed PAID
// receipt is an accurate, itemized breakdown of that table's orders.
//
//   400 nothing to settle / invalid payment method / invalid tip attribution
//   404 unknown table
//   200 SettleTableResult
export const POST = withAuth<{ id: string }>(
  { permission: "orders:settle", requireTenant: true },
  async (req, ctx, route) => {
    try {
      const { id } = await route.params;

      let paymentMethod = "CASH";
      let tipAmount = 0;
      let tipToUserId: string | null = null;
      const body = (await req.json().catch(() => null)) as {
        paymentMethod?: string;
        tipAmount?: number;
        tipToUserId?: string;
      } | null;
      if (body?.paymentMethod !== undefined && body?.paymentMethod !== null) {
        const method = String(body.paymentMethod);
        if (!PAYMENT_METHODS.includes(method as (typeof PAYMENT_METHODS)[number])) {
          return jsonError("Invalid payment method.", 400);
        }
        paymentMethod = method;
      }
      // #55 — tip input: a positive amount requires a waiter to attribute
      // it to; anything else settles without a tip (backwards compatible).
      if (body?.tipAmount !== undefined && body?.tipAmount !== null) {
        const raw = Number(body.tipAmount);
        if (!Number.isFinite(raw) || raw < 0 || raw > 100_000) {
          return jsonError("Invalid tip amount.", 400);
        }
        tipAmount = Math.round(raw * 100) / 100;
      }
      if (tipAmount > 0) {
        const waiterId = String(body?.tipToUserId ?? "").trim();
        if (!waiterId) {
          return jsonError("A tip requires a waiter to attribute it to.", 400);
        }
        tipToUserId = waiterId;
      }

      const outcome = await settleTableBill(
        id,
        ctx.tenantId,
        paymentMethod,
        tipAmount > 0 && tipToUserId ? { amount: tipAmount, toUserId: tipToUserId } : undefined
      );
      if (!outcome.ok) {
        return outcome.status === 400
          ? jsonError("Invalid tip attribution — pick an active waiter of this workspace.", 400)
          : jsonError("Table not found.", 404);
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

      // #55 — tip audit entry (waiter oversight trail).
      if (outcome.tip) {
        await logAudit({
          actorEmail: ctx.user.email,
          actorName: ctx.user.name,
          action: "TIP_RECORDED",
          targetType: "table",
          targetName: `Table ${outcome.bill.table.number} · ${ctx.tenant.name}`,
          details: JSON.stringify({
            tenantId: ctx.tenantId,
            tableNumber: outcome.bill.table.number,
            waiterId: outcome.tip.waiterId,
            waiterName: outcome.tip.waiterName,
            tipAmount: outcome.tip.amount,
            paymentMethod,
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
        // #55 — waiters watching the floor hear about their tip instantly.
        tip: outcome.tip,
      });

      return NextResponse.json({
        table: outcome.bill.table,
        settledOrders: outcome.settledOrders,
        paymentMethod,
        closedAt: outcome.closedAt.toISOString(),
        // Phase 8 — points accrued to the checked-in loyalty member.
        loyaltyAccrual: outcome.loyaltyAccrual,
        // #55 — the tip recorded with this settlement.
        tip: outcome.tip,
        // The settled bill is the PRINT payload — the shared cart is cleared
        // by the settlement, so it is stripped (never printed as "pending").
        bill: {
          ...outcome.bill,
          cart: [],
          paymentMethod,
          tip: outcome.tip ? { amount: outcome.tip.amount, waiterName: outcome.tip.waiterName } : null,
        },
      });
    } catch (err) {
      console.error("[tenant/tables/settle POST] failed", err);
      return jsonError("Failed to settle the table.", 500);
    }
  }
);
