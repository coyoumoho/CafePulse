// Shared Phase 3 analytics helpers (server-side only).
//
// Every consumer is a tenant-scoped route: all loaders take an explicit
// `tenantId` and filter Prisma queries by it — tenant isolation is absolute.

import { db } from "@/lib/db";
import { parseOrderItems, round2 } from "@/lib/dto";
import { PAYMENT_METHODS } from "@/lib/types";
import type {
  CategoryRevenuePoint,
  FinancialReport,
  OrderItemSnapshot,
  PaymentMethodTotal,
  ReportDailyRow,
  ReportItemRow,
  TopItem,
} from "@/lib/types";

/* ------------------------------ date ranges ------------------------------ */

export interface AnalyticsRange {
  from: Date; // start of the `from` day (local time)
  to: Date; // end of the `to` day (23:59:59.999, local time)
  fromStr: string; // YYYY-MM-DD
  toStr: string; // YYYY-MM-DD
  days: number; // inclusive day count
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Strictly parses a YYYY-MM-DD string into a local start-of-day Date. */
function parseDay(value: string | null): Date | null {
  if (!value || !DATE_RE.test(value)) return null;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return null;
  return date;
}

function dayKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Resolves the `from`/`to` query parameters of an analytics endpoint.
 * Defaults to the last 7 days (from = today−6, to = today). Returns null for
 * invalid dates, an inverted range, or a span longer than 366 days. A future
 * `to` is clamped to the end of today.
 */
export function resolveRange(searchParams: URLSearchParams): AnalyticsRange | null {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  let from: Date | null;
  let to: Date | null;

  if (searchParams.has("from")) {
    from = parseDay(searchParams.get("from"));
  } else {
    from = new Date(todayStart);
    from.setDate(from.getDate() - 6);
  }
  if (searchParams.has("to")) {
    to = parseDay(searchParams.get("to"));
  } else {
    to = new Date(todayStart);
  }
  if (!from || !to || from > to) return null;

  // Never look into the future: clamp `to` to today.
  if (to > todayStart) to = new Date(todayStart);
  if (from > to) return null;

  const days = Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1;
  if (days > 366) return null;

  const toEnd = new Date(to.getFullYear(), to.getMonth(), to.getDate(), 23, 59, 59, 999);
  return { from, to: toEnd, fromStr: dayKey(from), toStr: dayKey(to), days };
}

/** One bucket per day in the range, oldest → newest. */
export interface DayBucket {
  date: string; // YYYY-MM-DD
  label: string; // weekday short ("Mon")
  start: Date;
  end: Date; // exclusive (start of the next day)
}

export function listDays(fromStr: string, toStr: string): DayBucket[] {
  const from = parseDay(fromStr);
  const to = parseDay(toStr);
  if (!from || !to || from > to) return [];

  const days: DayBucket[] = [];
  const cursor = new Date(from);
  while (cursor <= to) {
    const start = new Date(cursor);
    days.push({
      date: dayKey(start),
      label: start.toLocaleDateString("en-US", { weekday: "short" }),
      start,
      end: new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1),
    });
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
}

/* ------------------------------ money helpers ------------------------------ */

/**
 * Order totals are TAX-INCLUSIVE: the collected tax is the portion of the
 * total above the net amount (0 when no tax is configured).
 */
export function taxPortionOf(total: number, taxRate: number): number {
  if (!taxRate) return 0;
  return round2(total - total / (1 + taxRate / 100));
}

/* ------------------------------ sales matcher ------------------------------ */

/** Menu item info exposed by the matcher (costs are per serving). */
export interface MatcherItemInfo {
  id: string;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  price: number;
  unitCost: number | null; // direct cost override
  hasRecipe: boolean;
  costPerServing: number; // recipe cost when lines exist, else unitCost ?? 0
  costConfigured: boolean; // recipe exists OR a direct unit cost is set
  categoryId: string | null;
  categoryName: string | null;
  categoryNameAr: string | null;
  categoryNameFr: string | null;
  categorySortOrder: number;
}

export interface SalesMatcher {
  /** All tenant menu items (available and not) with cost/category info. */
  items: MatcherItemInfo[];
  /** Maps a snapshot line to the current menu item (by id, else by name). */
  match(snapshot: OrderItemSnapshot): MatcherItemInfo | null;
  /** Recipe-derived cost per serving, or the direct unitCost fallback. */
  costPerServing(menuItemId: string): number;
}

/**
 * Loads the tenant's menu items (+ categories) and recipe lines (+ ingredients)
 * and builds a matcher that attributes order snapshot lines — which may carry
 * `menuItemId` (Phase 3+) or only a `name` (legacy) — to current menu items.
 */
export async function buildSalesMatcher(tenantId: string): Promise<SalesMatcher> {
  const [menuItems, recipeItems] = await Promise.all([
    db.menuItem.findMany({ where: { tenantId }, include: { category: true } }),
    db.recipeItem.findMany({ where: { menuItem: { tenantId } }, include: { ingredient: true } }),
  ]);

  const linesByItem = new Map<string, typeof recipeItems>();
  for (const line of recipeItems) {
    const bucket = linesByItem.get(line.menuItemId);
    if (bucket) bucket.push(line);
    else linesByItem.set(line.menuItemId, [line]);
  }

  const items: MatcherItemInfo[] = menuItems.map((item) => {
    const lines = linesByItem.get(item.id) ?? [];
    const recipeCost = lines.reduce((sum, l) => sum + l.qty * l.ingredient.unitCost, 0);
    return {
      id: item.id,
      name: item.name,
      nameAr: item.nameAr,
      nameFr: item.nameFr,
      price: item.price,
      unitCost: item.unitCost,
      hasRecipe: lines.length > 0,
      costPerServing: lines.length ? round2(recipeCost) : (item.unitCost ?? 0),
      costConfigured: lines.length > 0 || item.unitCost != null,
      categoryId: item.categoryId,
      categoryName: item.category?.name ?? null,
      categoryNameAr: item.category?.nameAr ?? null,
      categoryNameFr: item.category?.nameFr ?? null,
      categorySortOrder: item.category?.sortOrder ?? -1,
    };
  });

  const byId = new Map(items.map((i) => [i.id, i]));
  const byName = new Map(items.map((i) => [i.name.trim().toLowerCase(), i]));

  return {
    items,
    costPerServing: (menuItemId) => byId.get(menuItemId)?.costPerServing ?? 0,
    match(snapshot) {
      const item =
        (snapshot.menuItemId ? byId.get(snapshot.menuItemId) : undefined) ??
        byName.get(snapshot.name.trim().toLowerCase());
      return item ?? null;
    },
  };
}

/* ------------------------------ order-line aggregation ------------------------------ */

/** Structural minimum the aggregators need from an Order row. */
export interface OrderLike {
  status: string;
  itemsJson: string;
}

/** Snapshot lines of every non-cancelled order (corrupt JSON degrades to []). */
export function orderLines(orders: readonly OrderLike[]): OrderItemSnapshot[] {
  const lines: OrderItemSnapshot[] = [];
  for (const order of orders) {
    if (order.status === "CANCELLED") continue;
    lines.push(...parseOrderItems(order.itemsJson));
  }
  return lines;
}

/** Top sellers aggregated by snapshot name, sorted by qty desc. */
export function topItemsFromOrders(orders: readonly OrderLike[], limit: number): TopItem[] {
  const agg = new Map<string, TopItem>();
  for (const line of orderLines(orders)) {
    const current = agg.get(line.name) ?? { name: line.name, qty: 0, revenue: 0 };
    current.qty += line.qty;
    current.revenue += line.qty * line.price;
    agg.set(line.name, current);
  }
  return [...agg.values()]
    .map((t) => ({ ...t, revenue: round2(t.revenue) }))
    .sort((a, b) => b.qty - a.qty)
    .slice(0, limit);
}

/** Revenue per category via the matcher; unmatched lines land in "Other". */
export function categoryRevenueFromOrders(
  orders: readonly OrderLike[],
  matcher: SalesMatcher
): CategoryRevenuePoint[] {
  const agg = new Map<string, CategoryRevenuePoint>();
  for (const line of orderLines(orders)) {
    const item = matcher.match(line);
    const key = item?.categoryId ?? "other";
    const current =
      agg.get(key) ??
      ({
        id: key,
        name: item?.categoryName ?? "Other",
        nameAr: item?.categoryNameAr ?? null,
        nameFr: item?.categoryNameFr ?? null,
        revenue: 0,
        qty: 0,
      } satisfies CategoryRevenuePoint);
    current.revenue += line.qty * line.price;
    current.qty += line.qty;
    agg.set(key, current);
  }
  return [...agg.values()]
    .map((c) => ({ ...c, revenue: round2(c.revenue) }))
    .sort((a, b) => b.revenue - a.revenue);
}

/** Paid-order totals per payment method; all three methods always present. */
export function paymentTotalsFromOrders(
  orders: readonly { status: string; paymentStatus: string; paymentMethod: string | null; total: number }[]
): PaymentMethodTotal[] {
  const totals: PaymentMethodTotal[] = (PAYMENT_METHODS as readonly string[]).map((method) => ({
    method,
    count: 0,
    amount: 0,
  }));
  const byMethod = new Map(totals.map((t) => [t.method, t]));
  for (const order of orders) {
    if (order.paymentStatus !== "PAID" || !order.paymentMethod) continue;
    const bucket = byMethod.get(order.paymentMethod);
    if (!bucket) continue; // unknown method values are ignored, not crashed on
    bucket.count += 1;
    bucket.amount += order.total;
  }
  return totals.map((t) => ({ ...t, amount: round2(t.amount) }));
}

/* ------------------------------ financial report ------------------------------ */

export interface ReportTenant {
  name: string;
  currency: string;
  taxRate: number;
  address: string | null;
  phone: string | null;
}

/**
 * Builds the full FinancialReport for a tenant and range. Shared by
 * GET /api/tenant/analytics/report and the CSV export route so the two can
 * never drift apart.
 */
export async function buildFinancialReport(
  tenantId: string,
  tenant: ReportTenant,
  range: AnalyticsRange
): Promise<FinancialReport> {
  const [orders, invoices, matcher] = await Promise.all([
    db.order.findMany({
      where: { tenantId, createdAt: { gte: range.from, lte: range.to } },
    }),
    db.invoice.findMany({
      where: { tenantId, status: "PAID", createdAt: { gte: range.from, lte: range.to } },
    }),
    buildSalesMatcher(tenantId),
  ]);

  const live = orders.filter((o) => o.status !== "CANCELLED");
  const gross = live.reduce((s, o) => s + o.total, 0);
  const tax = live.reduce((s, o) => s + taxPortionOf(o.total, tenant.taxRate), 0);

  const daily: ReportDailyRow[] = listDays(range.fromStr, range.toStr).map((day) => {
    const dayOrders = live.filter((o) => o.createdAt >= day.start && o.createdAt < day.end);
    const dayGross = dayOrders.reduce((s, o) => s + o.total, 0);
    const dayTax = dayOrders.reduce((s, o) => s + taxPortionOf(o.total, tenant.taxRate), 0);
    return {
      date: day.date,
      orders: dayOrders.length,
      gross: round2(dayGross),
      tax: round2(dayTax),
      net: round2(dayGross - dayTax),
    };
  });

  const itemAgg = new Map<string, ReportItemRow>();
  for (const line of orderLines(orders)) {
    const current = itemAgg.get(line.name) ?? { name: line.name, qty: 0, revenue: 0 };
    current.qty += line.qty;
    current.revenue += line.qty * line.price;
    itemAgg.set(line.name, current);
  }
  const items: ReportItemRow[] = [...itemAgg.values()]
    .map((i) => ({ ...i, revenue: round2(i.revenue) }))
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 20);

  return {
    tenant: {
      name: tenant.name,
      currency: tenant.currency,
      taxRate: tenant.taxRate,
      address: tenant.address,
      phone: tenant.phone,
    },
    range: { from: range.fromStr, to: range.toStr, days: range.days },
    generatedAt: new Date().toISOString(),
    summary: {
      grossRevenue: round2(gross),
      netRevenue: round2(gross - tax),
      taxCollected: round2(tax),
      totalOrders: live.length,
      avgOrderValue: live.length ? round2(gross / live.length) : 0,
      paidOrders: orders.filter((o) => o.paymentStatus === "PAID").length,
      unpaidOrders: live.filter((o) => o.paymentStatus === "UNPAID").length,
      cancelledOrders: orders.filter((o) => o.status === "CANCELLED").length,
      paymentTotals: paymentTotalsFromOrders(orders),
      invoiceCount: invoices.length,
      invoiceTotal: round2(invoices.reduce((s, i) => s + i.total, 0)),
    },
    daily,
    items,
    categories: categoryRevenueFromOrders(orders, matcher),
  };
}
