// Table order sessions — the DB-level binding between a table's QR menu,
// its shared shopping cart and its live bill.
//
// A table "sitting" (TableSession) opens lazily when a guest adds the first
// cart item or places the first order, and closes when staff settles the
// bill. The guest cart is persisted as CartLine rows ON the session, so:
//
//   - every device scanning the SAME table QR shares ONE cart,
//   - a reload / different phone / incognito window resumes the same cart,
//   - the kitchen routes orders by the order's tableId (unchanged), and
//   - the table bill aggregates ALL unpaid orders of that sitting, computed
//     LIVE from the database on every request (no stored placeholders).
//
// Legacy rows (orders placed before this refactor, sessionId = null) are
// still billed: the bill simply selects the table's UNPAID, non-cancelled
// orders regardless of session.

import type { CafeTable, CartLine, MenuItem, Order, TableSession, Tenant, User } from "@prisma/client";
import { db } from "@/lib/db";
import { parseOrderItems, round2, toOrderDTO } from "@/lib/dto";
import { computeEffectivePrices, type EffectivePrice } from "@/lib/pricing";
import { accrualPoints, tierFor } from "@/lib/loyalty";
import type {
  BillOrderDTO,
  OrderDTO,
  PublicCartLine,
  PublicSessionResponse,
  TableBillDTO,
  TableBillSummary,
} from "@/lib/types";

/* ------------------------------ loyalty member lookups ------------------------------ */

/** Minimal member summary embedded in session/bill payloads. */
async function loyaltyMemberSummary(
  userId: string | null
): Promise<{ id: string; name: string; tier: string } | null> {
  if (!userId) return null;
  const member = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, loyaltyLifetimePoints: true, role: true, isActive: true },
  });
  if (!member || member.role !== "CUSTOMER" || !member.isActive) return null;
  return { id: member.id, name: member.name, tier: tierFor(member.loyaltyLifetimePoints).key };
}

/* ------------------------------ session lookup ------------------------------ */

/** The table's OPEN sitting, or null when the table is free. */
export async function findOpenSession(tableId: string): Promise<TableSession | null> {
  return db.tableSession.findFirst({
    where: { tableId, status: "OPEN" },
    orderBy: { openedAt: "desc" },
  });
}

// In-process per-table serialization: two guests at the same table hitting
// "add to cart" at the same moment must never open two sessions. Calls for
// the same table are chained onto one promise; the second caller re-checks
// for the session the first caller created.
const openSessionLocks = new Map<string, Promise<TableSession>>();

/**
 * Generic per-SESSION chaining mutex — serializes cart mutations, checkout
 * and settlement for the SAME table sitting within this process, so two
 * devices at one table can never double-checkout or interleave a cart write
 * with an order placement. Rejection-safe: a failed task never poisons the
 * chain for the next caller.
 */
const sessionLocks = new Map<string, Promise<unknown>>();

export async function withSessionLock<T>(sessionId: string, task: () => Promise<T>): Promise<T> {
  const previous = sessionLocks.get(sessionId) ?? Promise.resolve();
  const chained = previous.catch(() => {}).then(task);
  sessionLocks.set(sessionId, chained);
  try {
    return await chained;
  } finally {
    if (sessionLocks.get(sessionId) === chained) sessionLocks.delete(sessionId);
  }
}

/**
 * Returns the table's OPEN sitting, creating it on first use (lazy open —
 * browsing the menu alone never opens a sitting).
 */
export async function getOrCreateOpenSession(table: {
  id: string;
  tenantId: string;
}): Promise<TableSession> {
  const existing = await findOpenSession(table.id);
  if (existing) return existing;

  const previous = openSessionLocks.get(table.id) ?? Promise.resolve();
  const chained = previous.catch(() => {}).then(async () => {
    const again = await findOpenSession(table.id);
    if (again) return again;
    return db.tableSession.create({
      data: { tenantId: table.tenantId, tableId: table.id },
    });
  });
  openSessionLocks.set(table.id, chained);
  try {
    return await chained;
  } finally {
    if (openSessionLocks.get(table.id) === chained) openSessionLocks.delete(table.id);
  }
}

/* ------------------------------ cart mapping ------------------------------ */

type CartLineWithItem = CartLine & { menuItem: MenuItem };

/** Maps a DB cart row to the public DTO with the LIVE effective unit price. */
export function toPublicCartLine(
  line: CartLineWithItem,
  effective: Map<string, EffectivePrice>
): PublicCartLine {
  const item = line.menuItem;
  const eff = effective.get(item.id);
  const price = eff?.hasRule ? eff.adjustedPrice : item.price;
  return {
    id: line.id,
    menuItemId: item.id,
    name: item.name,
    nameAr: item.nameAr,
    nameFr: item.nameFr,
    imageUrl: item.imageUrl,
    price,
    qty: line.qty,
    notes: line.notes,
    stockLeft: item.trackStock ? Math.max(item.stockCount, 0) : null,
    available: item.available,
  };
}

/** Loads the session's cart lines (with menu items) in placement order. */
export async function loadCartLines(sessionId: string): Promise<CartLineWithItem[]> {
  return db.cartLine.findMany({
    where: { sessionId },
    orderBy: { createdAt: "asc" },
    include: { menuItem: true },
  });
}

/* ------------------------------ public session payload ------------------------------ */

/**
 * Builds the guest-facing session payload: open sitting (if any), the shared
 * cart and every non-cancelled order of this sitting (newest first).
 */
export async function buildPublicSessionPayload(
  table: CafeTable & { tenant: Tenant }
): Promise<PublicSessionResponse> {
  const session = await findOpenSession(table.id);
  if (!session) return { session: null, cart: [], orders: [] };

  const [lines, orders, effective, loyaltyMember] = await Promise.all([
    loadCartLines(session.id),
    db.order.findMany({
      where: { sessionId: session.id, status: { not: "CANCELLED" } },
      orderBy: { createdAt: "desc" },
      take: 20,
      include: { table: true, invoice: true },
    }),
    computeEffectivePrices(table.tenantId),
    loyaltyMemberSummary(session.loyaltyUserId),
  ]);

  const orderDTOs: OrderDTO[] = orders.map((o) =>
    toOrderDTO({
      ...o,
      table: o.table ? { number: o.table.number, label: o.table.label } : null,
      invoice: o.invoice ? { id: o.invoice.id, number: o.invoice.number } : null,
    })
  );

  return {
    session: {
      id: session.id,
      openedAt: session.openedAt.toISOString(),
      loyaltyMember,
    },
    cart: lines.map((line) => toPublicCartLine(line, effective)),
    orders: orderDTOs,
  };
}

/* ------------------------------ live bill computation ------------------------------ */

/** Minimal order row shape needed for bill math. */
interface OrderRowForBill {
  itemsJson: string;
  total: number;
  /** Phase 8 — loyalty reward discount captured at checkout (pre-tax). */
  loyaltyDiscount?: number | null;
  loyaltyRewardName?: string | null;
}

/**
 * Real-time taxable subtotal of one order from its DB row: the itemized sum
 * MINUS the loyalty reward discount. Falls back to the stored total
 * (tax-inclusive back-out, discount-aware) only when the snapshot is
 * corrupt/empty.
 */
export function orderSubtotalFromRow(order: OrderRowForBill, taxRate: number): number {
  const discount = Math.max(0, order.loyaltyDiscount ?? 0);
  const items = parseOrderItems(order.itemsJson);
  if (items.length > 0) {
    const itemsSum = round2(items.reduce((sum, i) => sum + i.qty * i.price, 0));
    return round2(Math.max(0, itemsSum - discount));
  }
  return round2(Math.max(0, order.total / (1 + taxRate / 100) - discount));
}

/** Itemized (pre-discount) sum of an order's snapshot lines. */
function orderItemsSubtotal(order: OrderRowForBill): number {
  const items = parseOrderItems(order.itemsJson);
  return round2(items.reduce((sum, i) => sum + i.qty * i.price, 0));
}

/** Orders that make up a table's running bill: unpaid and not cancelled. */
export function billableOrdersWhere(tableId: string) {
  return {
    tableId,
    paymentStatus: "UNPAID" as const,
    status: { not: "CANCELLED" as const },
  };
}

function toBillOrder(order: Order, taxRate: number): BillOrderDTO {
  const loyaltyDiscount = round2(Math.max(0, order.loyaltyDiscount ?? 0));
  const itemsSubtotal = orderItemsSubtotal(order);
  const subtotal = round2(Math.max(0, itemsSubtotal - loyaltyDiscount));
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    createdAt: order.createdAt.toISOString(),
    status: order.status as BillOrderDTO["status"],
    paymentStatus: order.paymentStatus as BillOrderDTO["paymentStatus"],
    items: parseOrderItems(order.itemsJson),
    loyaltyDiscount,
    loyaltyRewardName: order.loyaltyRewardName ?? null,
    subtotal,
    total: round2(subtotal * (1 + taxRate / 100)),
  };
}

/**
 * Computes the table's REAL-TIME itemized bill straight from the database:
 * every unpaid, non-cancelled order of the table (session-bound or legacy)
 * plus the shared cart lines that were not sent to the kitchen yet.
 * Totals use the tenant's LIVE tax rate — nothing is read from stored
 * receipt snapshots.
 *
 * `maxOrders` caps the display list (default 60); settlement passes a huge
 * cap so a long sitting is settled in full.
 */
export async function buildTableBill(
  tableId: string,
  tenantId: string,
  maxOrders = 60
): Promise<TableBillDTO | null> {
  const table = await db.cafeTable.findFirst({
    where: { id: tableId, tenantId },
    include: { tenant: true },
  });
  if (!table) return null;

  const [session, orders] = await Promise.all([
    findOpenSession(table.id),
    db.order.findMany({
      where: billableOrdersWhere(table.id),
      orderBy: { createdAt: "asc" },
      take: maxOrders,
    }),
  ]);

  const taxRate = table.tenant.taxRate;
  const billOrders = orders.map((o) => toBillOrder(o, taxRate));

  const cartLines = session ? await loadCartLines(session.id) : [];
  const effective = await computeEffectivePrices(tenantId);
  const cart = cartLines.map((line) => toPublicCartLine(line, effective));
  const loyaltyMember = await loyaltyMemberSummary(session?.loyaltyUserId ?? null);

  const itemsSubtotal = round2(orders.reduce((sum, o) => sum + orderItemsSubtotal(o), 0));
  const discount = round2(billOrders.reduce((sum, o) => sum + o.loyaltyDiscount, 0));
  const subtotal = round2(Math.max(0, itemsSubtotal - discount));
  const taxAmount = round2((subtotal * taxRate) / 100);
  const itemCount = billOrders.reduce(
    (sum, o) => sum + o.items.reduce((n, i) => n + i.qty, 0),
    0
  );

  return {
    table: { id: table.id, number: table.number, label: table.label },
    session: session
      ? { id: session.id, openedAt: session.openedAt.toISOString() }
      : null,
    cart,
    orders: billOrders,
    currency: table.tenant.currency,
    taxRate,
    totals: {
      itemsSubtotal,
      discount,
      subtotal,
      taxAmount,
      total: round2(subtotal + taxAmount),
      itemCount,
    },
    loyaltyMember,
    generatedAt: new Date().toISOString(),
  };
}

/* ------------------------------ bill summaries (tables list) ------------------------------ */

/**
 * Live bill summary for EVERY table of a tenant in three queries — feeds the
 * tables view grid (open bills, shared-cart badges) without N+1 loads.
 */
export async function summarizeTableBills(
  tenantId: string
): Promise<Map<string, TableBillSummary>> {
  const [sessions, cartLines, orders, tenant] = await Promise.all([
    db.tableSession.findMany({
      where: { tenantId, status: "OPEN" },
      select: { id: true, tableId: true, openedAt: true },
    }),
    db.cartLine.findMany({
      where: { session: { tenantId, status: "OPEN" } },
      select: { sessionId: true, qty: true },
    }),
    db.order.findMany({
      where: { tenantId, tableId: { not: null }, paymentStatus: "UNPAID", status: { not: "CANCELLED" } },
      select: { tableId: true, itemsJson: true, total: true, loyaltyDiscount: true },
    }),
    db.tenant.findUnique({ where: { id: tenantId }, select: { taxRate: true } }),
  ]);

  const taxRate = tenant?.taxRate ?? 0;

  // Total cart quantity per session.
  const qtyBySession = new Map<string, number>();
  for (const line of cartLines) {
    qtyBySession.set(line.sessionId, (qtyBySession.get(line.sessionId) ?? 0) + line.qty);
  }

  const summaries = new Map<string, TableBillSummary>();
  for (const session of sessions) {
    summaries.set(session.tableId, {
      sessionId: session.id,
      openedAt: session.openedAt.toISOString(),
      orderCount: 0,
      totalDue: 0,
      cartQty: qtyBySession.get(session.id) ?? 0,
    });
  }
  // Aggregate exactly like buildTableBill (sum of subtotals, one tax
  // application) so the grid always matches the bill dialog to the cent.
  const subtotalAcc = new Map<string, number>();
  for (const order of orders) {
    if (!order.tableId) continue;
    const entry: TableBillSummary =
      summaries.get(order.tableId) ?? {
        sessionId: null,
        openedAt: null,
        orderCount: 0,
        totalDue: 0,
        cartQty: 0,
      };
    entry.orderCount += 1;
    subtotalAcc.set(
      order.tableId,
      round2((subtotalAcc.get(order.tableId) ?? 0) + orderSubtotalFromRow(order, taxRate))
    );
    entry.totalDue = round2((subtotalAcc.get(order.tableId) ?? 0) * (1 + taxRate / 100));
    summaries.set(order.tableId, entry);
  }
  return summaries;
}

/* ------------------------------ settlement ------------------------------ */

export type SettleTableOutcome =
  | {
      ok: true;
      settledOrders: number;
      closedAt: Date;
      bill: TableBillDTO;
      /** Phase 8 — points accrued at settlement (member checked in). */
      loyaltyAccrual: { memberId: string; memberName: string; points: number; tier: string } | null;
      /** #55 — tip recorded at settlement and attributed to its waiter. */
      tip: { waiterId: string; waiterName: string; amount: number } | null;
    }
  | { ok: false; status: 404 | 400 };

/** #55 — a waiter tip to record at settlement. `toUserId` must be an active
 *  OWNER / MANAGER / STAFF member of the settling tenant (validated against
 *  the fresh DB row inside this module — never trusted from the caller). */
export interface SettlementTip {
  amount: number;
  toUserId: string;
}

/**
 * Closes the table's OPEN sitting when nothing is left on it (no unpaid
 * orders, no cart lines) — called after the legacy PER-ORDER settle flow so
 * a fully paid table never leaks its old sitting (orders or cart) to the
 * next guests.
 */
export async function closeSessionIfDrained(tableId: string): Promise<void> {
  const session = await findOpenSession(tableId);
  if (!session) return;
  const [unpaidOrders, cartLines] = await Promise.all([
    db.order.count({ where: billableOrdersWhere(tableId) }),
    db.cartLine.count({ where: { sessionId: session.id } }),
  ]);
  if (unpaidOrders === 0 && cartLines === 0) {
    await db.tableSession.update({
      where: { id: session.id },
      data: { status: "CLOSED", closedAt: new Date() },
    });
  }
}

/**
 * Settles the table's whole bill in ONE atomic transaction: every unpaid,
 * non-cancelled order of the table becomes COMPLETED + PAID (payment method
 * captured), their invoices flip to PAID, the sitting closes and the shared
 * cart clears. Returns the bill EXACTLY as it was settled so the caller can
 * print the PAID receipt from real data.
 *
 * Phase 8 — LOYALTY ACCRUAL: when a loyalty member is checked in on the
 * sitting, points for the settled bill total accrue to that member INSIDE
 * the same transaction (balance + lifetime + visitCount + ledger row), so
 * the points engine is atomic with the payment it rewards.
 *
 * A sitting with ZERO unpaid orders is still settleable — it simply closes
 * the sitting and clears any abandoned shared cart (ghost-cart recovery).
 * The whole operation runs under the per-session lock, so it can never
 * interleave with a concurrent checkout or cart mutation.
 */
export async function settleTableBill(
  tableId: string,
  tenantId: string,
  paymentMethod: string,
  tip?: SettlementTip
): Promise<SettleTableOutcome> {
  // Real-time bill — computed INSIDE the lock so an in-flight checkout can
  // never slip past the settlement (it waits for the lock, then lands on the
  // next sitting).
  const session = await findOpenSession(tableId);
  const run = async (): Promise<SettleTableOutcome> => {
    const bill = await buildTableBill(tableId, tenantId, 1_000_000);
    if (!bill) return { ok: false, status: 404 };

    const now = new Date();
    const orderIds = bill.orders.map((o) => o.id);

    // Phase 8 — the checked-in member (revalidated against the fresh DB row
    // inside the transaction; role/active state is never trusted from the
    // pre-transaction bill computation).
    const memberId = session?.loyaltyUserId ?? null;
    let member: User | null = null;
    if (memberId) {
      const candidate = await db.user.findUnique({ where: { id: memberId } });
      if (candidate && candidate.role === "CUSTOMER" && candidate.isActive && candidate.tenantId === tenantId) {
        member = candidate;
      }
    }
    const multiplier = member ? tierFor(member.loyaltyLifetimePoints).multiplier : 1;
    const pointsPerUnit = bill.totals.total > 0
      ? (await db.tenant.findUnique({ where: { id: tenantId }, select: { loyaltyPointsPerUnit: true } }))?.loyaltyPointsPerUnit ?? 1
      : 0;
    const points = member ? accrualPoints(bill.totals.total, pointsPerUnit, multiplier) : 0;

    // #55 — tip attribution: the waiter receiving the tip, revalidated against
    // the fresh DB row INSIDE the settlement path (active OWNER/MANAGER/STAFF
    // member of this tenant). A tip is only meaningful on a real settled bill
    // — ghost-cart clears (zero orders) never record one.
    let tipRow: { waiterId: string; waiterName: string; amount: number } | null = null;
    if (tip && tip.amount > 0 && bill.orders.length > 0) {
      const waiter = await db.user.findUnique({ where: { id: tip.toUserId } });
      if (
        !waiter ||
        !waiter.isActive ||
        waiter.tenantId !== tenantId ||
        (waiter.role !== "OWNER" && waiter.role !== "MANAGER" && waiter.role !== "STAFF")
      ) {
        return { ok: false, status: 400 };
      }
      tipRow = { waiterId: waiter.id, waiterName: waiter.name, amount: round2(tip.amount) };
    }

    await db.$transaction(async (tx) => {
      if (orderIds.length > 0) {
        await tx.order.updateMany({
          where: { id: { in: orderIds } },
          data: {
            status: "COMPLETED",
            paymentStatus: "PAID",
            paidAt: now,
            paymentMethod,
          },
        });
        await tx.invoice.updateMany({
          where: { orderId: { in: orderIds } },
          data: { status: "PAID" },
        });
      }
      if (bill.session) {
        await tx.tableSession.update({
          where: { id: bill.session.id },
          data: {
            status: "CLOSED",
            closedAt: now,
            paymentMethod,
            // #55 — the tip moves with the settlement, atomically.
            ...(tipRow
              ? {
                  tipAmount: tipRow.amount,
                  tipToUserId: tipRow.waiterId,
                  tipToUserName: tipRow.waiterName,
                }
              : {}),
          },
        });
        await tx.cartLine.deleteMany({ where: { sessionId: bill.session.id } });
      }

      // Phase 8 — atomic accrual: balance, lifetime, visit frequency AND the
      // ledger row move together with the payment flip.
      if (member && points > 0) {
        await tx.user.update({
          where: { id: member.id },
          data: {
            loyaltyPoints: { increment: points },
            loyaltyLifetimePoints: { increment: points },
            visitCount: { increment: 1 },
          },
        });
        await tx.loyaltyTransaction.create({
          data: {
            tenantId,
            userId: member.id,
            kind: "ACCRUAL",
            points,
            note: `Bill settled · Table ${bill.table.number} · ${paymentMethod.toLowerCase()}`,
          },
        });
      }
    });

    return {
      ok: true,
      settledOrders: bill.orders.length,
      closedAt: now,
      bill,
      loyaltyAccrual: member && points > 0
        ? { memberId: member.id, memberName: member.name, points, tier: tierFor(member.loyaltyLifetimePoints).key }
        : null,
      tip: tipRow,
    };
  };

  return session ? withSessionLock(session.id, run) : run();
}
