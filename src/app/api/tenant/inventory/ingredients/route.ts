import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { round2 } from "@/lib/dto";
import { INGREDIENT_UNITS, type IngredientDTO } from "@/lib/types";

/** Maps an Ingredient row to its DTO (usedInCount is computed by the caller). */
function toIngredientDTO(
  ingredient: {
    id: string;
    name: string;
    nameAr: string | null;
    nameFr: string | null;
    unit: string;
    unitCost: number;
    stockQty: number;
    lowStockAt: number;
    updatedAt: Date;
  },
  usedInCount: number
): IngredientDTO {
  return {
    id: ingredient.id,
    name: ingredient.name,
    nameAr: ingredient.nameAr,
    nameFr: ingredient.nameFr,
    unit: ingredient.unit,
    unitCost: ingredient.unitCost,
    stockQty: ingredient.stockQty,
    lowStockAt: ingredient.lowStockAt,
    isLow: ingredient.stockQty <= ingredient.lowStockAt,
    usedInCount,
    updatedAt: ingredient.updatedAt.toISOString(),
  };
}

interface IngredientPayloadBody {
  name?: string;
  nameAr?: string | null;
  nameFr?: string | null;
  unit?: string;
  unitCost?: number;
  stockQty?: number;
  lowStockAt?: number;
}

// GET /api/tenant/inventory/ingredients — all tenant ingredients with
// recipe-usage counts and low-stock flags, sorted by name.
export const GET = withAuth({ permission: "inventory:read", requireTenant: true }, async (_req, ctx) => {
  try {
    const [ingredients, recipeLinks] = await Promise.all([
      db.ingredient.findMany({ where: { tenantId: ctx.tenantId } }),
      db.recipeItem.findMany({
        where: { ingredient: { tenantId: ctx.tenantId } },
        select: { ingredientId: true },
      }),
    ]);

    const usedCount = new Map<string, number>();
    for (const link of recipeLinks) {
      usedCount.set(link.ingredientId, (usedCount.get(link.ingredientId) ?? 0) + 1);
    }

    ingredients.sort((a, b) => a.name.localeCompare(b.name));

    const data: IngredientDTO[] = ingredients.map((i) => toIngredientDTO(i, usedCount.get(i.id) ?? 0));
    return NextResponse.json({ ingredients: data });
  } catch (err) {
    console.error("[tenant/inventory/ingredients GET] failed", err);
    return jsonError("Failed to load ingredients.", 500);
  }
});

// POST /api/tenant/inventory/ingredients — create an ingredient.
// Reads are open to all roles; writes (inventory:write) are OWNER/MANAGER.
export const POST = withAuth({ permission: "inventory:write", requireTenant: true }, async (req, ctx) => {
  try {
    const body = (await req.json().catch(() => null)) as IngredientPayloadBody | null;

    const name = String(body?.name ?? "").trim();
    if (name.length < 1 || name.length > 60) {
      return jsonError("Ingredient name is required (1-60 characters).", 400);
    }

    let nameAr: string | null = null;
    if (typeof body?.nameAr === "string") {
      const trimmed = body.nameAr.trim();
      if (trimmed.length > 60) return jsonError("Arabic name must be at most 60 characters.", 400);
      nameAr = trimmed || null;
    }
    let nameFr: string | null = null;
    if (typeof body?.nameFr === "string") {
      const trimmed = body.nameFr.trim();
      if (trimmed.length > 60) return jsonError("French name must be at most 60 characters.", 400);
      nameFr = trimmed || null;
    }

    const unit = String(body?.unit ?? "");
    if (!(INGREDIENT_UNITS as readonly string[]).includes(unit)) {
      return jsonError("Unit must be one of: g, ml, unit.", 400);
    }

    const unitCost = Number(body?.unitCost);
    if (!Number.isFinite(unitCost) || unitCost < 0 || unitCost > 1_000_000) {
      return jsonError("Unit cost must be between 0 and 1000000.", 400);
    }

    // stockQty may be negative (counting drift corrections are allowed).
    const stockQty = body?.stockQty === undefined ? 0 : Number(body.stockQty);
    if (!Number.isFinite(stockQty) || stockQty < -1_000_000 || stockQty > 1_000_000) {
      return jsonError("Stock quantity must be between -1000000 and 1000000.", 400);
    }

    const lowStockAt = body?.lowStockAt === undefined ? 0 : Number(body.lowStockAt);
    if (!Number.isFinite(lowStockAt) || lowStockAt < 0 || lowStockAt > 1_000_000) {
      return jsonError("Low-stock threshold must be between 0 and 1000000.", 400);
    }

    const created = await db.ingredient.create({
      data: {
        tenantId: ctx.tenantId,
        name,
        nameAr,
        nameFr,
        unit,
        unitCost: round2(unitCost),
        stockQty,
        lowStockAt,
      },
    });

    return NextResponse.json({ ingredient: toIngredientDTO(created, 0) }, { status: 201 });
  } catch (err) {
    console.error("[tenant/inventory/ingredients POST] failed", err);
    return jsonError("Failed to create ingredient.", 500);
  }
});
