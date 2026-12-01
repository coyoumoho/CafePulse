// Shared resolver + response builder for the PUBLIC customer menu.
//
// Two resolution paths, one authoritative result:
//   1. DETERMINISTIC (new):  { cafe: <tenant slug>, table: <table number> }
//      — exactly what the table QR codes encode (`/?cafe=<slug>&table=<N>`).
//   2. LEGACY:                { token: <qrToken> }
//      — keeps QR codes printed before the deterministic refactor working.
//
// Both paths return the SAME validated (table, tenant) pair with identical
// error semantics, so the public menu endpoint and the public order endpoint
// can never disagree about which table an order belongs to.

import type { CafeTable, Tenant } from "@prisma/client";
import { db } from "@/lib/db";
import { computeEffectivePrices } from "@/lib/pricing";
import { round2 } from "@/lib/dto";
import type { PublicCategory, PublicMenuResponse, PublicMenuItem } from "@/lib/types";

export type TableWithTenant = CafeTable & { tenant: Tenant };

export type PublicTableResolution =
  | { ok: true; table: TableWithTenant }
  | { ok: false; status: 400 | 404 | 410; error: string };

/** Table number bounds shared by every public entry point. */
export function isValidTableNumber(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 9999;
}

/**
 * Resolves the target table from EITHER the deterministic (cafe slug, table
 * number) pair OR a legacy QR token.
 *
 * Error contract (shared by the menu + order endpoints):
 *   400 malformed input          404 unknown/deactivated table or café
 *   410 suspended café
 */
export async function resolvePublicTable(input: {
  cafe?: unknown;
  table?: unknown;
  token?: unknown;
}): Promise<PublicTableResolution> {
  const cafe = typeof input.cafe === "string" ? input.cafe.trim() : "";
  const tableNo = input.table === undefined ? NaN : Number(input.table);
  const token = typeof input.token === "string" ? input.token.trim() : "";

  if (cafe || input.table !== undefined) {
    // Deterministic path — both parts are required and validated.
    if (!cafe || cafe.length > 60) {
      return { ok: false, status: 400, error: "Invalid café reference." };
    }
    if (!isValidTableNumber(tableNo)) {
      return { ok: false, status: 400, error: "Invalid table number." };
    }

    const tenant = await db.tenant.findUnique({ where: { slug: cafe } });
    if (!tenant) {
      return {
        ok: false,
        status: 404,
        error: "This table is not available. Please ask our staff for help.",
      };
    }
    if (tenant.status === "SUSPENDED") {
      return { ok: false, status: 410, error: "This café is currently unavailable." };
    }

    const table = await db.cafeTable.findFirst({
      where: { tenantId: tenant.id, number: tableNo },
      include: { tenant: true },
    });
    if (!table || !table.isActive) {
      return {
        ok: false,
        status: 404,
        error: "This table is not available. Please ask our staff for help.",
      };
    }
    return { ok: true, table };
  }

  // Legacy token path.
  if (!token) {
    return { ok: false, status: 400, error: "Missing table QR code." };
  }
  const table = await db.cafeTable.findUnique({
    where: { qrToken: token },
    include: { tenant: true },
  });
  if (!table || !table.isActive) {
    return {
      ok: false,
      status: 404,
      error: "This table is not available. Please ask our staff for help.",
    };
  }
  if (table.tenant.status === "SUSPENDED") {
    return { ok: false, status: 410, error: "This café is currently unavailable." };
  }
  return { ok: true, table };
}

/**
 * Builds the guest-facing menu payload for a resolved table.
 *
 * Only orderable items are exposed (available === true, must belong to a
 * category to appear on the digital menu), and prices are the tenant's
 * EFFECTIVE prices for right now (Phase 4 dynamic pricing with margin
 * guardrails). Zero administrative data leaks into this payload.
 */
export async function buildPublicMenuResponse(
  table: TableWithTenant
): Promise<PublicMenuResponse> {
  const [categories, items] = await Promise.all([
    db.category.findMany({
      where: { tenantId: table.tenantId },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    }),
    db.menuItem.findMany({
      // Only orderable items: available === true. Tracked items keep their
      // stockLeft so the UI can badge "sold out" when it hits 0.
      where: { tenantId: table.tenantId, available: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    }),
  ]);

  // Phase 4 — dynamic pricing: the QR menu shows the tenant's EFFECTIVE
  // prices for right now (rules + margin guardrails). Guests see a discount
  // badge when a rule lowers an item's price.
  const effective = await computeEffectivePrices(table.tenantId);

  const toPublicItem = (i: (typeof items)[number]): PublicMenuItem => {
    const eff = effective.get(i.id);
    const price = eff?.hasRule ? eff.adjustedPrice : i.price;
    const discounted = !!eff?.hasRule && eff.adjustmentPct < 0 && price < i.price;
    return {
      id: i.id,
      name: i.name,
      nameAr: i.nameAr,
      nameFr: i.nameFr,
      description: i.description,
      descriptionAr: i.descriptionAr,
      descriptionFr: i.descriptionFr,
      price,
      imageUrl: i.imageUrl,
      available: i.available,
      stockLeft: i.trackStock ? Math.max(i.stockCount, 0) : null,
      ...(discounted
        ? {
            basePrice: i.price,
            discountPct: round2(Math.min(99, ((i.price - price) / i.price) * 100)),
          }
        : {}),
    };
  };

  // Categories in tenant-defined order, each with its ordered items;
  // items without a category are skipped (they are not on the digital menu).
  const byCategory = new Map<string, PublicMenuItem[]>();
  for (const item of items) {
    if (!item.categoryId) continue;
    const list = byCategory.get(item.categoryId) ?? [];
    list.push(toPublicItem(item));
    byCategory.set(item.categoryId, list);
  }

  const publicCategories: PublicCategory[] = categories.map((c) => ({
    id: c.id,
    name: c.name,
    nameAr: c.nameAr,
    nameFr: c.nameFr,
    items: byCategory.get(c.id) ?? [],
  }));

  return {
    tenant: {
      name: table.tenant.name,
      slug: table.tenant.slug,
      currency: table.tenant.currency,
      taxRate: table.tenant.taxRate,
      address: table.tenant.address,
      phone: table.tenant.phone,
      // Loyalty Integration — the earning rate so the QR menu can tease
      // exactly how many points an order will collect at settlement.
      loyaltyPointsPerUnit: table.tenant.loyaltyPointsPerUnit,
    },
    table: {
      id: table.id,
      number: table.number,
      label: table.label,
      seats: table.seats,
    },
    categories: publicCategories,
  };
}
