import { NextResponse } from "next/server";
import type { Invoice, Order, Reward } from "@prisma/client";
import { db } from "@/lib/db";
import { broadcast } from "@/lib/realtime";
import { checkIngredientStockAlerts, notifyRoles } from "@/lib/notifications";
import { computeEffectivePrices } from "@/lib/pricing";
import { logAudit } from "@/lib/audit";
import { round2, toInvoiceDTO, toOrderDTO } from "@/lib/dto";
import { resolvePublicTable } from "@/lib/public-menu";
import { getOrCreateOpenSession, findOpenSession, loadCartLines } from "@/lib/table-session";
import { authenticateMember, buildRedemptionGuardrail, computeRewardDiscount } from "@/lib/loyalty";
import type { OrderItemSnapshot, ReceiptContent } from "@/lib/types";
// POST /api/public/orders — a customer places an order from the QR menu.
// Public: NO auth. Strict validation; prices ALWAYS come from the database.
//
// Two sources, ONE order pipeline:
//   { checkout: true, cafe, table }   convert the table's DB-persisted shared
//                                     cart into an order (the cart IS the
//                                     source — line items come from the DB).
//   { items: [...], cafe, table }     direct item list (legacy path).
//
// Either way the order is tied to ONE table row AND to that table's OPEN
// TableSession (created lazily if none exists yet) — the DB-level binding
// that routes the order to the kitchen display with the right table number
// and rolls it into the table's live bill.
//
//   400 invalid payload (shape, 1–20 lines, qty 1–20, notes ≤ 200, name ≤ 40,
//       unknown/unavailable items, malformed cafe/table, empty cart on checkout)
//   404 café/table unknown or deactivated
//   410 café suspended
//   409 a tracked item is sold out
//   429 rate limited (8 orders / 60 s per table)
//   201 { order, invoice }

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_ORDERS = 8;

/** In-memory sliding-window rate limiter, keyed by the TABLE ID — the same
 * physical table is limited identically whether it orders via its new
 * deterministic QR URL or a legacy printed token. */
const rateBuckets = new Map<string, number[]>();

function isRateLimited(key: string): boolean {
  const now = Date.now();
  const bucket = (rateBuckets.get(key) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (bucket.length >= RATE_MAX_ORDERS) {
    rateBuckets.set(key, bucket);
    return true;
  }
  bucket.push(now);
  rateBuckets.set(key, bucket);

  // Opportunistic cleanup so the map cannot grow unbounded.
  if (rateBuckets.size > 500) {
    for (const [k, timestamps] of rateBuckets) {
      if (timestamps.every((t) => now - t >= RATE_WINDOW_MS)) rateBuckets.delete(k);
    }
  }
  return false;
}

interface ParsedLine {
  menuItemId: string;
  quantity: number;
  notes: string | null;
}

export async function POST(req: Request): Promise<Response> {
  try {
    const body = (await req.json().catch(() => null)) as {
      cafe?: string;
      table?: number;
      qrToken?: string;
      checkout?: boolean;
      items?: { menuItemId?: string; quantity?: number; notes?: string }[] | null;
      customerName?: string;
      /** Phase 8 — loyalty member token (QR-menu loyalty sign-in). */
      loyaltyToken?: string;
      /** Phase 8 — reward to redeem against this order. */
      rewardId?: string;
    } | null;

    const checkout = body?.checkout === true;

    let customerName: string | null = null;
    if (body?.customerName !== undefined && body?.customerName !== null) {
      customerName = String(body.customerName).trim();
      if (customerName.length > 40) {
        return NextResponse.json({ error: "Customer name must be at most 40 characters." }, { status: 400 });
      }
    }

    /* ------------------ table + tenant (deterministic or legacy) ------------------ */

    // One authoritative resolver for the menu endpoint and this one: the
    // (cafe slug, table number) pair from the new QR URLs, or a legacy token.
    // The resolved table row is what the order is bound to below.
    const resolved = await resolvePublicTable({
      cafe: body?.cafe,
      table: body?.table,
      token: body?.qrToken,
    });
    if (!resolved.ok) {
      return NextResponse.json({ error: resolved.error }, { status: resolved.status });
    }
    const table = resolved.table;

    if (isRateLimited(`t:${table.id}`)) {
      return NextResponse.json(
        { error: "Too many orders from this table. Please wait a moment and try again." },
        { status: 429 }
      );
    }

    if (!customerName) customerName = `Table ${table.number}`;

    /* ------------------ line items: shared cart (checkout) or direct list ------------------ */

    let lines: ParsedLine[] = [];
    let cartSessionId: string | null = null;
    let cartLineIds: string[] = [];

    if (checkout) {
      if (Array.isArray(body?.items) && body!.items!.length > 0) {
        return NextResponse.json(
          { error: "checkout cannot be combined with an explicit items list." },
          { status: 400 }
        );
      }
      // The table's DB-persisted cart IS the order source — the shopping cart
      // is bound to this table's session at the database level.
      const session = await findOpenSession(table.id);
      if (!session) {
        return NextResponse.json({ error: "Your cart is empty." }, { status: 400 });
      }
      const cartLines = await loadCartLines(session.id);
      if (cartLines.length === 0) {
        return NextResponse.json({ error: "Your cart is empty." }, { status: 400 });
      }
      cartSessionId = session.id;
      // Line ids power the transactional CLAIM below: the order is only
      // created if THIS request is the one that deleted these exact rows —
      // two devices checking out simultaneously can never both succeed.
      cartLineIds = cartLines.map((line) => line.id);
      lines = cartLines.map((line) => ({
        menuItemId: line.menuItemId,
        quantity: line.qty,
        notes: line.notes,
      }));
    } else {
      const rawLines = Array.isArray(body?.items) ? body!.items! : [];
      if (rawLines.length < 1 || rawLines.length > 20) {
        return NextResponse.json({ error: "An order must contain between 1 and 20 items." }, { status: 400 });
      }
      for (const raw of rawLines) {
        const menuItemId = String(raw?.menuItemId ?? "").trim();
        if (!menuItemId) {
          return NextResponse.json({ error: "Invalid menu item." }, { status: 400 });
        }
        const quantity = Number(raw?.quantity);
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
          return NextResponse.json({ error: "Quantity must be between 1 and 20." }, { status: 400 });
        }
        let notes: string | null = null;
        if (raw?.notes !== undefined && raw?.notes !== null) {
          const trimmed = String(raw.notes).trim();
          if (trimmed.length > 200) {
            return NextResponse.json({ error: "Item notes must be at most 200 characters." }, { status: 400 });
          }
          notes = trimmed || null;
        }
        lines.push({ menuItemId, quantity, notes });
      }
    }

    /* ------------------------------ items from DB ------------------------------ */

    const ids = [...new Set(lines.map((l) => l.menuItemId))];
    const menuItems = await db.menuItem.findMany({
      where: { id: { in: ids }, tenantId: table.tenantId },
    });
    const itemById = new Map(menuItems.map((m) => [m.id, m]));

    for (const line of lines) {
      const item = itemById.get(line.menuItemId);
      if (!item) {
        return NextResponse.json({ error: "Some items are no longer on the menu." }, { status: 400 });
      }
      if (!item.available) {
        return NextResponse.json({ error: "Some items are currently unavailable." }, { status: 400 });
      }
    }

    // Total requested quantity per item (duplicate lines are merged for stock).
    const qtyById = new Map<string, number>();
    for (const line of lines) {
      qtyById.set(line.menuItemId, (qtyById.get(line.menuItemId) ?? 0) + line.quantity);
    }

    const soldOut: string[] = [];
    for (const [id, qty] of qtyById) {
      const item = itemById.get(id);
      if (item?.trackStock && item.stockCount < qty) {
        soldOut.push(item.name);
      }
    }
    if (soldOut.length > 0) {
      return NextResponse.json(
        { error: `Sold out: ${soldOut.join(", ")}.`, soldOut },
        { status: 409 }
      );
    }

    /* ------------------------------ dynamic pricing (Phase 4) ------------------------------ */

    // Effective prices RIGHT NOW (rules + margin guardrails). The customer
    // pays the adjusted price; every adjustment is logged for audit.
    const effectivePrices = await computeEffectivePrices(table.tenantId);

    /* ------------------------------ loyalty redemption (Phase 8) ------------------------------ */

    // Optional reward redemption during checkout: the member's balance is
    // validated BEFORE any discount is applied, and the discount is clamped
    // by the tenant's margin floor — the same guardrail semantics as the
    // Phase 4 dynamic pricing engine.
    let loyalty: {
      memberId: string;
      memberName: string;
      memberEmail: string;
      reward: Reward;
      discount: number;
      clamped: boolean;
      pointsBefore: number;
    } | null = null;

    if (body?.loyaltyToken && body?.rewardId) {
      // Checkout carries the member token in the body (the QR menu keeps it
      // in localStorage); re-attach it as a header for the shared authenticator.
      const headerAuth = new Request(req.url, {
        headers: { authorization: `Bearer ${String(body.loyaltyToken)}` },
      });
      const memberAuth = await authenticateMember(headerAuth, table.tenantId);
      if (!memberAuth.ok) {
        return NextResponse.json({ error: memberAuth.error }, { status: memberAuth.status });
      }

      const reward = await db.reward.findUnique({
        where: { id: String(body.rewardId) },
        include: { menuItem: true },
      });
      if (!reward || reward.tenantId !== table.tenantId) {
        return NextResponse.json({ error: "This reward is not available." }, { status: 400 });
      }

      // Balance validation happens BEFORE any discount is applied.
      if (memberAuth.user.loyaltyPoints < reward.pointsCost) {
        return NextResponse.json(
          {
            error: "Not enough points for this reward.",
            code: "INSUFFICIENT_POINTS",
            balance: memberAuth.user.loyaltyPoints,
            pointsCost: reward.pointsCost,
          },
          { status: 400 }
        );
      }

      loyalty = {
        memberId: memberAuth.user.id,
        memberName: memberAuth.user.name,
        memberEmail: memberAuth.user.email,
        reward,
        discount: 0,
        clamped: false,
        pointsBefore: memberAuth.user.loyaltyPoints,
      };
    }

    /* ------------------------------ snapshot + totals ------------------------------ */

    const snapshot: OrderItemSnapshot[] = lines.map((line) => {
      const item = itemById.get(line.menuItemId)!;
      const eff = effectivePrices.get(item.id);
      const price = eff?.hasRule ? eff.adjustedPrice : item.price;
      return {
        // menuItemId lets analytics attribute the line even after renames.
        menuItemId: item.id,
        name: item.name,
        nameAr: item.nameAr,
        nameFr: item.nameFr,
        qty: line.quantity,
        price,
        notes: line.notes,
        // Dynamic pricing capture (absent on legacy snapshots).
        ...(eff?.hasRule
          ? {
              basePrice: eff.basePrice,
              adjustmentPct: eff.adjustmentPct,
              ruleName: eff.ruleName ?? undefined,
            }
          : {}),
      };
    });

    const subtotalBeforeDiscount = round2(snapshot.reduce((sum, i) => sum + i.qty * i.price, 0));

    // Phase 8 — apply the validated reward redemption (margin guardrail may
    // clamp the discount; a clamped redemption is still logged with the
    // clamped flag for financial reconciliation).
    if (loyalty) {
      const tenant = await db.tenant.findUnique({
        where: { id: table.tenantId },
        select: { loyaltyMarginFloorPct: true },
      });
      const guardrail = await buildRedemptionGuardrail(
        table.tenantId,
        tenant?.loyaltyMarginFloorPct ?? 20
      );
      const redemption = computeRewardDiscount(
        loyalty.reward,
        snapshot.map((s) => ({ menuItemId: s.menuItemId ?? null, qty: s.qty, price: s.price })),
        guardrail
      );
      if (!redemption.ok) {
        return NextResponse.json(
          { error: redemption.error, code: redemption.code },
          { status: 400 }
        );
      }
      loyalty.discount = redemption.discount;
      loyalty.clamped = redemption.clamped;
    }

    const subtotal = round2(Math.max(0, subtotalBeforeDiscount - (loyalty?.discount ?? 0)));
    const taxRate = table.tenant.taxRate;
    const taxAmount = round2((subtotal * taxRate) / 100);
    const total = round2(subtotal + taxAmount);
    const tenantId = table.tenantId;

    // Every order belongs to the table's OPEN sitting — created lazily here
    // so even direct-list orders roll into the table's live bill.
    const session = cartSessionId
      ? await findOpenSession(table.id)
      : await getOrCreateOpenSession({ id: table.id, tenantId });
    const sessionId = session?.id ?? null;

    /* ------------------------------ ingredient burn (Phase 3) ------------------------------ */

    // Recipe lines of the ordered items, loaded BEFORE the transaction: one
    // map of ingredientId -> total quantity consumed by this order.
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

    class CartChangedError extends Error {
      constructor() {
        super("CART_CHANGED");
      }
    }

    /** Phase 8 — the conditional points burn lost the race (a concurrent
     * redemption spent the balance first). Throwing ROLLS BACK the whole
     * transaction, restoring the cart lines — returning null would commit. */
    class PointsSpentError extends Error {
      constructor() {
        super("POINTS_SPENT");
      }
    }

    let created: { order: Order; invoice: Invoice; pointsAfter: number | null } | null = null;
    let pointsAfter: number | null = null;
    try {
      created = await db.$transaction(async (tx) => {
      const maxOrder = await tx.order.aggregate({ where: { tenantId }, _max: { orderNumber: true } });
      const orderNumber = (maxOrder._max.orderNumber ?? 0) + 1;
      const maxInvoice = await tx.invoice.aggregate({ where: { tenantId }, _max: { number: true } });
      const invoiceNumber = (maxInvoice._max.number ?? 0) + 1;

      // CHECKOUT CLAIM: this order is only created if THIS request deleted
      // the exact cart rows it read. A concurrent checkout (or a cart edit)
      // that changed the rows first aborts the whole transaction — no
      // double orders, no silently swallowed lines.
      if (cartSessionId) {
        const claim = await tx.cartLine.deleteMany({
          where: { id: { in: cartLineIds } },
        });
        if (claim.count !== cartLineIds.length) {
          throw new CartChangedError();
        }
      }

      // Phase 8 — ATOMIC redemption: the points burn only succeeds when the
      // member's live balance still covers the reward (conditional update).
      // A concurrent redemption that spent the points first aborts this
      // whole transaction — no double spends, no negative balances.
      if (loyalty) {
        const burn = await tx.user.updateMany({
          where: {
            id: loyalty.memberId,
            role: "CUSTOMER",
            loyaltyPoints: { gte: loyalty.reward.pointsCost },
          },
          data: { loyaltyPoints: { decrement: loyalty.reward.pointsCost } },
        });
        if (burn.count !== 1) {
          throw new PointsSpentError();
        }
      }

      const order = await tx.order.create({
        data: {
          tenantId,
          tableId: table.id,
          sessionId,
          orderNumber,
          customerName,
          orderType: "DINE_IN",
          status: "PENDING",
          paymentStatus: "UNPAID",
          total,
          itemsJson: JSON.stringify(snapshot),
          // Phase 7 — guest self-ordered via the QR menu (attribution).
          createdBySource: "CUSTOMER",
          // Phase 8 — loyalty redemption captured on the order.
          ...(loyalty
            ? {
                loyaltyUserId: loyalty.memberId,
                loyaltyRewardId: loyalty.reward.id,
                loyaltyRewardName: loyalty.reward.name,
                loyaltyDiscount: loyalty.discount,
                loyaltyPointsSpent: loyalty.reward.pointsCost,
              }
            : {}),
        },
      });

      const content: ReceiptContent = {
        tenantName: table.tenant.name,
        tenantAddress: table.tenant.address,
        tenantPhone: table.tenant.phone,
        currency: table.tenant.currency,
        orderNumber,
        orderType: "DINE_IN",
        tableNumber: table.number,
        tableLabel: table.label,
        items: snapshot,
        subtotal,
        taxRate,
        taxAmount,
        total,
        status: "UNPAID",
        createdAt: order.createdAt.toISOString(),
        // Phase 8 — redemption snapshot for the printed receipt.
        ...(loyalty
          ? { loyaltyDiscount: loyalty.discount, loyaltyRewardName: loyalty.reward.name }
          : {}),
      };

      const invoice = await tx.invoice.create({
        data: {
          tenantId,
          orderId: order.id,
          number: invoiceNumber,
          subtotal,
          taxRate,
          taxAmount,
          total,
          currency: table.tenant.currency,
          status: "UNPAID",
          contentJson: JSON.stringify(content),
        },
      });

      // Checkout: the claimed cart lines became this order (deleted above).

      // Decrement stock for tracked items.
      for (const [id, qty] of qtyById) {
        const item = itemById.get(id)!;
        if (item.trackStock) {
          await tx.menuItem.update({ where: { id }, data: { stockCount: { decrement: qty } } });
        }
      }

      // Ingredient auto-deduction: a SOFT tracker — resulting stock may go
      // negative on drift, the order itself is never rejected.
      for (const [ingredientId, burnQty] of ingredientBurn) {
        await tx.ingredient.update({
          where: { id: ingredientId },
          data: { stockQty: { decrement: burnQty } },
        });
        await tx.stockMovement.create({
          data: {
            tenantId,
            ingredientId,
            delta: -burnQty,
            reason: "ORDER",
            refOrderId: order.id,
            note: `Order #${orderNumber}`,
            actorName: customerName,
          },
        });
      }

      // Phase 4 — immutable record of every dynamic price adjustment applied
      // to this order (the pricing audit trail).
      for (const line of lines) {
        const item = itemById.get(line.menuItemId)!;
        const eff = effectivePrices.get(item.id);
        if (!eff?.hasRule) continue;
        await tx.priceAdjustmentLog.create({
          data: {
            tenantId,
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

      // Phase 8 — the immutable ledger row: the redemption context is
      // captured with the order for financial reconciliation.
      if (loyalty) {
        await tx.loyaltyTransaction.create({
          data: {
            tenantId,
            userId: loyalty.memberId,
            kind: "REDEMPTION",
            points: -loyalty.reward.pointsCost,
            orderNumber,
            rewardId: loyalty.reward.id,
            rewardName: loyalty.reward.name,
            discountAmount: loyalty.discount,
            clamped: loyalty.clamped,
            note: `Redeemed on order #${orderNumber} · Table ${table.number}`,
          },
        });
      }

      return {
        order,
        invoice,
        pointsAfter: loyalty ? loyalty.pointsBefore - loyalty.reward.pointsCost : null,
      };
      });
    } catch (err) {
      if (err instanceof CartChangedError) {
        return NextResponse.json(
          { error: "Your cart just changed. Please review it and try again." },
          { status: 409 }
        );
      }
      if (err instanceof PointsSpentError) {
        return NextResponse.json(
          {
            error: "Not enough points for this reward.",
            code: "INSUFFICIENT_POINTS",
          },
          { status: 400 }
        );
      }
      throw err;
    }
    if (!created) {
      return NextResponse.json({ error: "Failed to place the order." }, { status: 500 });
    }
    pointsAfter = created.pointsAfter;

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

    await broadcast(`tenant:${tenantId}`, "order:new", {
      order: orderDTO,
      autoPrint: table.tenant.autoPrintOnOrder,
    });
    if (sessionId) {
      // The table's shared cart changed (checkout emptied it) — bill views
      // subscribed to the tenant room refresh live.
      await broadcast(`tenant:${tenantId}`, "cart:updated", {
        tableId: table.id,
        tableNumber: table.number,
        cartQty: 0,
      });
    }

    // Phase 6 — realtime notification fan-out: the kitchen + waiters hear
    // the new QR order instantly (chime + toast + notification center), with
    // the exact table number.
    await notifyRoles(tenantId, ["STAFF", "MANAGER"], {
      type: "ORDER_NEW",
      title: `New order #${created.order.orderNumber}`,
      message: `Table ${table.number} placed order #${created.order.orderNumber} (${snapshot.length} line(s), ${total}).`,
      link: "dashboard/orders",
      entityId: created.order.id,
      payload: {
        table: table.number,
        number: created.order.orderNumber,
        count: snapshot.reduce((sum, line) => sum + line.qty, 0),
        total,
      },
    });

    // Phase 6 — ingredient threshold alerts after the auto-deduction (low
    // stock / out of stock, deduped per ingredient).
    await checkIngredientStockAlerts(tenantId, [...ingredientBurn.keys()]);

    // Platform audit entry when dynamic pricing shaped this order.
    const adjustedCount = lines.filter((l) => effectivePrices.get(l.menuItemId)?.hasRule).length;
    if (adjustedCount > 0) {
      await logAudit({
        actorEmail: customerName,
        actorName: customerName,
        action: "PRICE_APPLIED",
        targetType: "order",
        targetName: `Order #${created.order.orderNumber} · ${table.tenant.name}`,
        details: JSON.stringify({ tenantId, orderId: created.order.id, adjustedLines: adjustedCount }),
      });
    }

    // Phase 8 — platform audit entry for every loyalty redemption (the
    // financial reconciliation trail pairs with the LoyaltyTransaction row).
    if (loyalty) {
      await logAudit({
        actorEmail: loyalty.memberEmail,
        actorName: loyalty.memberName,
        action: "LOYALTY_REDEEMED",
        targetType: "order",
        targetName: `Order #${created.order.orderNumber} · ${table.tenant.name}`,
        details: JSON.stringify({
          tenantId,
          memberId: loyalty.memberId,
          rewardId: loyalty.reward.id,
          rewardName: loyalty.reward.name,
          pointsSpent: loyalty.reward.pointsCost,
          discount: loyalty.discount,
          clamped: loyalty.clamped,
          orderNumber: created.order.orderNumber,
        }),
      });
    }

    return NextResponse.json(
      {
        order: orderDTO,
        invoice: invoiceDTO,
        // Phase 8 — the redemption outcome (balance after the burn).
        ...(loyalty
          ? {
              loyalty: {
                rewardName: loyalty.reward.name,
                pointsSpent: loyalty.reward.pointsCost,
                discount: loyalty.discount,
                clamped: loyalty.clamped,
                pointsAfter,
              },
            }
          : {}),
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("[public/orders POST] failed", err);
    return NextResponse.json({ error: "Failed to place the order." }, { status: 500 });
  }
}
