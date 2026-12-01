import { NextResponse } from "next/server";
import type { Invoice, Order } from "@prisma/client";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { broadcast } from "@/lib/realtime";
import { checkIngredientStockAlerts, notifyRoles } from "@/lib/notifications";
import { computeEffectivePrices } from "@/lib/pricing";
import { logAudit } from "@/lib/audit";
import { toInvoiceDTO, toOrderDTO } from "@/lib/dto";
import { getOrCreateOpenSession } from "@/lib/table-session";
import { parseScannedTableRef } from "@/lib/tables";
import { ORDER_STATUSES, type OrderDTO, type OrderItemSnapshot, type ReceiptContent } from "@/lib/types";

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

/* ------------------------------------------------------------------------- */
/*  Phase 7 — WAITER-ASSISTED ORDER ENTRY                                     */
/* ------------------------------------------------------------------------- */
//
// POST /api/tenant/orders — a signed-in waiter/manager enters an order on
// behalf of guests who cannot (or choose not to) order from their own
// device. Authenticated (orders:write), tenant-scoped and attributed.
//
// Body:
//   tableId?      id of the table (from the floor grid)
//   tableNumber?  table number (typed in)
//   qr?           RAW string scanned off the table's QR code (deterministic
//                 `?cafe=<slug>&table=<N>` URL or a legacy token)
//   items:        [{ menuItemId, quantity, notes? }] (1–20 lines)
//   customerName? guest name for the ticket (≤ 40 chars, optional)
//   notes?        order-level note (≤ 200 chars)
//
// The order is bound to the table row AND to that table's OPEN TableSession
// (created lazily — the waiter's scan OPENS the active sitting), runs the
// exact same pipeline as a guest QR order (availability, dynamic pricing,
// stock + ingredient burn, invoice, realtime KDS broadcast, notifications)
// and is attributed to the entering staff member on the order row itself
// plus the platform audit log (ORDER_STAFF_CREATED).
//
//   400 invalid payload / no table reference / unknown items
//   404 table or menu items not found (in this workspace)
//   409 a tracked item is sold out
//   429 rate limited (20 staff orders / 60 s per user)
//   201 { order, invoice }

const STAFF_RATE_WINDOW_MS = 60_000;
const STAFF_RATE_MAX_ORDERS = 20;

/** In-memory sliding-window rate limiter keyed by the staff user id. */
const staffRateBuckets = new Map<string, number[]>();

function isStaffRateLimited(userId: string): boolean {
  const now = Date.now();
  const bucket = (staffRateBuckets.get(userId) ?? []).filter((t) => now - t < STAFF_RATE_WINDOW_MS);
  if (bucket.length >= STAFF_RATE_MAX_ORDERS) {
    staffRateBuckets.set(userId, bucket);
    return true;
  }
  bucket.push(now);
  staffRateBuckets.set(userId, bucket);
  if (staffRateBuckets.size > 500) {
    for (const [k, timestamps] of staffRateBuckets) {
      if (timestamps.every((t) => now - t >= STAFF_RATE_WINDOW_MS)) staffRateBuckets.delete(k);
    }
  }
  return false;
}

interface StaffOrderLine {
  menuItemId: string;
  quantity: number;
  notes: string | null;
}

export const POST = withAuth(
  { permission: "orders:write", requireTenant: true },
  async (req, ctx) => {
    try {
      const body = (await req.json().catch(() => null)) as {
        tableId?: string;
        tableNumber?: number;
        qr?: string;
        items?: { menuItemId?: string; quantity?: number; notes?: string }[] | null;
        customerName?: string;
        notes?: string;
      } | null;

      if (isStaffRateLimited(ctx.user.id)) {
        return jsonError("Too many orders entered too quickly. Please wait a moment.", 429);
      }

      /* ------------------ table resolution (id / number / scanned QR) ------------------ */

      const tableId = typeof body?.tableId === "string" ? body.tableId.trim() : "";
      const tableNumber =
        body?.tableNumber === undefined ? NaN : Number(body.tableNumber);
      const qr = typeof body?.qr === "string" ? body.qr.trim() : "";

      if (!tableId && !qr && (body?.tableNumber === undefined || !Number.isInteger(tableNumber))) {
        return jsonError("A table is required: pass tableId, tableNumber or a scanned QR string.", 400);
      }

      let table: {
        id: string;
        number: number;
        label: string | null;
        tenantId: string;
        isActive: boolean;
        tenant: { name: string; slug: string; currency: string; taxRate: number; address: string | null; phone: string | null; autoPrintOnOrder: boolean };
      } | null = null;

      if (tableId) {
        table = await db.cafeTable.findFirst({
          where: { id: tableId, tenantId: ctx.tenantId },
          include: { tenant: { select: { name: true, slug: true, currency: true, taxRate: true, address: true, phone: true, autoPrintOnOrder: true } } },
        });
      } else if (qr) {
        // A scanned QR ALWAYS resolves to a table of THIS workspace — a code
        // from another café is rejected with a dedicated message.
        const ref = parseScannedTableRef(qr);
        if (!ref) {
          return jsonError("This QR code is not a CafePulse table code.", 400);
        }
        if (ref.cafe) {
          const tenant = await db.tenant.findUnique({ where: { slug: ref.cafe } });
          if (!tenant || tenant.id !== ctx.tenantId) {
            return jsonError("This QR code belongs to another café, not your workspace.", 404);
          }
          table = await db.cafeTable.findFirst({
            where: { tenantId: ctx.tenantId, number: ref.table! },
            include: { tenant: { select: { name: true, slug: true, currency: true, taxRate: true, address: true, phone: true, autoPrintOnOrder: true } } },
          });
        } else {
          table = await db.cafeTable.findUnique({
            where: { qrToken: ref.token! },
            include: { tenant: { select: { name: true, slug: true, currency: true, taxRate: true, address: true, phone: true, autoPrintOnOrder: true } } },
          });
          if (table && table.tenantId !== ctx.tenantId) {
            return jsonError("This QR code belongs to another café, not your workspace.", 404);
          }
        }
      } else {
        table = await db.cafeTable.findFirst({
          where: { tenantId: ctx.tenantId, number: tableNumber },
          include: { tenant: { select: { name: true, slug: true, currency: true, taxRate: true, address: true, phone: true, autoPrintOnOrder: true } } },
        });
      }

      if (!table || !table.isActive) {
        return jsonError("Table not found or deactivated in this workspace.", 404);
      }
      // The tenant context above guarantees table.tenantId === ctx.tenantId
      // for id/number lookups; QR lookups verified the same above.
      const tenant = table.tenant;

      /* ------------------------------ line items ------------------------------ */

      const rawLines = Array.isArray(body?.items) ? body!.items! : [];
      if (rawLines.length < 1 || rawLines.length > 20) {
        return jsonError("An order must contain between 1 and 20 items.", 400);
      }
      const lines: StaffOrderLine[] = [];
      for (const raw of rawLines) {
        const menuItemId = String(raw?.menuItemId ?? "").trim();
        if (!menuItemId) return jsonError("Invalid menu item.", 400);
        const quantity = Number(raw?.quantity);
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
          return jsonError("Quantity must be between 1 and 20.", 400);
        }
        let lineNotes: string | null = null;
        if (raw?.notes !== undefined && raw?.notes !== null) {
          const trimmed = String(raw.notes).trim();
          if (trimmed.length > 200) {
            return jsonError("Item notes must be at most 200 characters.", 400);
          }
          lineNotes = trimmed || null;
        }
        lines.push({ menuItemId, quantity, notes: lineNotes });
      }

      let orderNotes: string | null = null;
      if (body?.notes !== undefined && body?.notes !== null) {
        const trimmed = String(body.notes).trim();
        if (trimmed.length > 200) {
          return jsonError("Order notes must be at most 200 characters.", 400);
        }
        orderNotes = trimmed || null;
      }

      let customerName = `Table ${table.number}`;
      if (body?.customerName !== undefined && body?.customerName !== null) {
        const trimmed = String(body.customerName).trim();
        if (trimmed.length > 40) {
          return jsonError("Customer name must be at most 40 characters.", 400);
        }
        if (trimmed) customerName = trimmed;
      }

      /* ------------------------------ items from DB ------------------------------ */

      const ids = [...new Set(lines.map((l) => l.menuItemId))];
      const menuItems = await db.menuItem.findMany({
        where: { id: { in: ids }, tenantId: ctx.tenantId },
      });
      const itemById = new Map(menuItems.map((m) => [m.id, m]));

      for (const line of lines) {
        const item = itemById.get(line.menuItemId);
        if (!item) return jsonError("Some items are not on your menu.", 400);
        if (!item.available) {
          return jsonError(`"${item.name}" is currently unavailable.`, 400);
        }
      }

      // Total requested quantity per item (duplicate lines merged for stock).
      const qtyById = new Map<string, number>();
      for (const line of lines) {
        qtyById.set(line.menuItemId, (qtyById.get(line.menuItemId) ?? 0) + line.quantity);
      }

      const soldOut: string[] = [];
      for (const [id, qty] of qtyById) {
        const item = itemById.get(id);
        if (item?.trackStock && item.stockCount < qty) soldOut.push(item.name);
      }
      if (soldOut.length > 0) {
        return NextResponse.json(
          { error: `Sold out: ${soldOut.join(", ")}.`, soldOut },
          { status: 409 }
        );
      }

      /* ------------------------------ dynamic pricing ------------------------------ */

      const effectivePrices = await computeEffectivePrices(ctx.tenantId);

      /* ------------------------------ snapshot + totals ------------------------------ */

      const snapshot: OrderItemSnapshot[] = lines.map((line) => {
        const item = itemById.get(line.menuItemId)!;
        const eff = effectivePrices.get(item.id);
        const price = eff?.hasRule ? eff.adjustedPrice : item.price;
        return {
          menuItemId: item.id,
          name: item.name,
          nameAr: item.nameAr,
          nameFr: item.nameFr,
          qty: line.quantity,
          price,
          notes: line.notes,
          ...(eff?.hasRule
            ? {
                basePrice: eff.basePrice,
                adjustmentPct: eff.adjustmentPct,
                ruleName: eff.ruleName ?? undefined,
              }
            : {}),
        };
      });

      const subtotal = round2(snapshot.reduce((sum, i) => sum + i.qty * i.price, 0));
      const taxRate = tenant.taxRate;
      const taxAmount = round2((subtotal * taxRate) / 100);
      const total = round2(subtotal + taxAmount);

      /* ------------------------------ session binding ------------------------------ */

      // The waiter's order belongs to the table's OPEN sitting — created
      // lazily here, exactly like a guest QR order. Scanning the code IS
      // opening the active table session.
      const session = await getOrCreateOpenSession({ id: table.id, tenantId: ctx.tenantId });
      const sessionId = session?.id ?? null;

      /* ------------------------------ ingredient burn ------------------------------ */

      const recipeLines = await db.recipeItem.findMany({
        where: { menuItemId: { in: ids } },
        include: { ingredient: true },
      });
      const ingredientBurn = new Map<string, number>();
      for (const recipe of recipeLines) {
        const orderedQty = qtyById.get(recipe.menuItemId) ?? 0;
        ingredientBurn.set(
          recipe.ingredientId,
          (ingredientBurn.get(recipe.ingredientId) ?? 0) + orderedQty * recipe.qty
        );
      }

      /* ------------------------------ persist (atomic) ------------------------------ */

      const staffName = ctx.user.name;
      const staffEmail = ctx.user.email;

      const created = await db.$transaction(async (tx) => {
        const maxOrder = await tx.order.aggregate({ where: { tenantId: ctx.tenantId }, _max: { orderNumber: true } });
        const orderNumber = (maxOrder._max.orderNumber ?? 0) + 1;
        const maxInvoice = await tx.invoice.aggregate({ where: { tenantId: ctx.tenantId }, _max: { number: true } });
        const invoiceNumber = (maxInvoice._max.number ?? 0) + 1;

        const order = await tx.order.create({
          data: {
            tenantId: ctx.tenantId,
            tableId: table!.id,
            sessionId,
            orderNumber,
            customerName,
            orderType: "DINE_IN",
            status: "PENDING",
            paymentStatus: "UNPAID",
            notes: orderNotes,
            total,
            itemsJson: JSON.stringify(snapshot),
            // Phase 7 — durable attribution of this manual entry.
            createdBySource: "STAFF",
            createdById: ctx.user.id,
            createdByName: staffName,
          },
        });

        const content: ReceiptContent = {
          tenantName: tenant.name,
          tenantAddress: tenant.address,
          tenantPhone: tenant.phone,
          currency: tenant.currency,
          orderNumber,
          orderType: "DINE_IN",
          tableNumber: table!.number,
          tableLabel: table!.label,
          items: snapshot,
          subtotal,
          taxRate,
          taxAmount,
          total,
          status: "UNPAID",
          createdAt: order.createdAt.toISOString(),
        };

        const invoice = await tx.invoice.create({
          data: {
            tenantId: ctx.tenantId,
            orderId: order.id,
            number: invoiceNumber,
            subtotal,
            taxRate,
            taxAmount,
            total,
            currency: tenant.currency,
            status: "UNPAID",
            contentJson: JSON.stringify(content),
          },
        });

        // Decrement stock for tracked items.
        for (const [id, qty] of qtyById) {
          const item = itemById.get(id)!;
          if (item.trackStock) {
            await tx.menuItem.update({ where: { id }, data: { stockCount: { decrement: qty } } });
          }
        }

        // Ingredient auto-deduction (soft tracker — identical to guest orders),
        // with the stock movement attributed to the entering staff member.
        for (const [ingredientId, burnQty] of ingredientBurn) {
          await tx.ingredient.update({
            where: { id: ingredientId },
            data: { stockQty: { decrement: burnQty } },
          });
          await tx.stockMovement.create({
            data: {
              tenantId: ctx.tenantId,
              ingredientId,
              delta: -burnQty,
              reason: "ORDER",
              refOrderId: order.id,
              note: `Order #${orderNumber} (staff)`,
              actorName: staffName,
            },
          });
        }

        // Phase 4 — immutable dynamic-pricing audit trail for this order.
        for (const line of lines) {
          const item = itemById.get(line.menuItemId)!;
          const eff = effectivePrices.get(item.id);
          if (!eff?.hasRule) continue;
          await tx.priceAdjustmentLog.create({
            data: {
              tenantId: ctx.tenantId,
              menuItemId: item.id,
              itemName: item.name,
              ruleId: eff.ruleId,
              ruleName: eff.ruleName ?? "",
              basePrice: eff.basePrice,
              adjustedPrice: eff.adjustedPrice,
              adjustmentPct: eff.adjustmentPct,
              finalMarginPct: eff.finalMarginPct,
              clamped: eff.clamped,
              source: "ORDER",
            },
          });
        }

        return { order, invoice };
      }) as { order: Order; invoice: Invoice };

      /* ------------------------------ response + realtime ------------------------------ */

      const orderDTO = toOrderDTO({
        ...created.order,
        table: { number: table.number, label: table.label },
        invoice: { id: created.invoice.id, number: created.invoice.number },
      });
      const invoiceDTO = toInvoiceDTO({
        ...created.invoice,
        order: { orderNumber: created.order.orderNumber, table: { number: table.number } },
      });

      // KDS updates in real time — the identical "order:new" event a guest
      // QR order fires, so the kitchen board behaves exactly the same.
      await broadcast(`tenant:${ctx.tenantId}`, "order:new", {
        order: orderDTO,
        autoPrint: tenant.autoPrintOnOrder,
      });

      // Phase 6 — kitchen + floor notification, attributed to the waiter.
      await notifyRoles(ctx.tenantId, ["STAFF", "MANAGER"], {
        type: "ORDER_NEW",
        title: `Order #${created.order.orderNumber} — table ${table.number}`,
        message: `${staffName} entered order #${created.order.orderNumber} for table ${table.number} (${snapshot.length} line(s), ${total}).`,
        link: "dashboard/orders",
        entityId: created.order.id,
        payload: {
          table: table.number,
          number: created.order.orderNumber,
          count: snapshot.reduce((sum, line) => sum + line.qty, 0),
          total,
          waiter: staffName,
        },
      });

      // Phase 6 — ingredient threshold alerts after the auto-deduction.
      await checkIngredientStockAlerts(ctx.tenantId, [...ingredientBurn.keys()]);

      // Platform audit log — manual order entry attributed to THIS staff
      // member (operational accountability trail, visible in the admin portal).
      await logAudit({
        actorEmail: staffEmail,
        actorName: staffName,
        action: "ORDER_STAFF_CREATED",
        targetType: "order",
        targetName: `Order #${created.order.orderNumber} · Table ${table.number} · ${tenant.name}`,
        details: JSON.stringify({
          tenantId: ctx.tenantId,
          orderId: created.order.id,
          tableNumber: table.number,
          sessionId,
          itemCount: snapshot.reduce((sum, line) => sum + line.qty, 0),
          total,
        }),
      });

      return NextResponse.json({ order: orderDTO, invoice: invoiceDTO }, { status: 201 });
    } catch (err) {
      console.error("[tenant/orders POST] failed", err);
      return jsonError("Failed to place the order.", 500);
    }
  }
);

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
