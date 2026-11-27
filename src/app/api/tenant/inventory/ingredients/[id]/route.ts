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

interface IngredientPatchBody {
  name?: string;
  nameAr?: string | null;
  nameFr?: string | null;
  unit?: string;
  unitCost?: number;
  stockQty?: number;
  lowStockAt?: number;
}

/** Loads an ingredient owned by this tenant, or null (never leaks other tenants' rows). */
async function loadOwnedIngredient(id: string, tenantId: string) {
  const ingredient = await db.ingredient.findUnique({ where: { id } });
  if (!ingredient || ingredient.tenantId !== tenantId) return null;
  return ingredient;
}

// PATCH /api/tenant/inventory/ingredients/[id] — partial update of the
// editable fields. 404 when the ingredient belongs to another workspace.
export const PATCH = withAuth<{ id: string }>(
  { permission: "inventory:write", requireTenant: true },
  async (req, ctx, route) => {
    const { id } = await route.params;
    const ingredient = await loadOwnedIngredient(id, ctx.tenantId);
    if (!ingredient) return jsonError("Ingredient not found.", 404);

    try {
      const body = (await req.json().catch(() => null)) as IngredientPatchBody | null;
      const data: Record<string, unknown> = {};

      if (body?.name !== undefined) {
        const name = String(body.name).trim();
        if (name.length < 1 || name.length > 60) {
          return jsonError("Ingredient name is required (1-60 characters).", 400);
        }
        data.name = name;
      }
      if (body?.nameAr !== undefined) {
        if (body.nameAr === null) data.nameAr = null;
        else {
          const trimmed = String(body.nameAr).trim();
          if (trimmed.length > 60) return jsonError("Arabic name must be at most 60 characters.", 400);
          data.nameAr = trimmed || null;
        }
      }
      if (body?.nameFr !== undefined) {
        if (body.nameFr === null) data.nameFr = null;
        else {
          const trimmed = String(body.nameFr).trim();
          if (trimmed.length > 60) return jsonError("French name must be at most 60 characters.", 400);
          data.nameFr = trimmed || null;
        }
      }
      if (body?.unit !== undefined) {
        const unit = String(body.unit);
        if (!(INGREDIENT_UNITS as readonly string[]).includes(unit)) {
          return jsonError("Unit must be one of: g, ml, unit.", 400);
        }
        data.unit = unit;
      }
      if (body?.unitCost !== undefined) {
        const unitCost = Number(body.unitCost);
        if (!Number.isFinite(unitCost) || unitCost < 0 || unitCost > 1_000_000) {
          return jsonError("Unit cost must be between 0 and 1000000.", 400);
        }
        data.unitCost = round2(unitCost);
      }
      if (body?.stockQty !== undefined) {
        const stockQty = Number(body.stockQty);
        if (!Number.isFinite(stockQty) || stockQty < -1_000_000 || stockQty > 1_000_000) {
          return jsonError("Stock quantity must be between -1000000 and 1000000.", 400);
        }
        data.stockQty = stockQty;
      }
      if (body?.lowStockAt !== undefined) {
        const lowStockAt = Number(body.lowStockAt);
        if (!Number.isFinite(lowStockAt) || lowStockAt < 0 || lowStockAt > 1_000_000) {
          return jsonError("Low-stock threshold must be between 0 and 1000000.", 400);
        }
        data.lowStockAt = lowStockAt;
      }

      if (Object.keys(data).length === 0) {
        return jsonError("At least one field must be provided.", 400);
      }

      const updated = await db.ingredient.update({ where: { id }, data });
      const usedInCount = await db.recipeItem.count({ where: { ingredientId: id } });

      return NextResponse.json({ ingredient: toIngredientDTO(updated, usedInCount) });
    } catch (err) {
      console.error("[tenant/inventory/ingredients PATCH] failed", err);
      return jsonError("Failed to update ingredient.", 500);
    }
  }
);

// DELETE /api/tenant/inventory/ingredients/[id] — recipe links and stock
// movements cascade via the Prisma relations.
export const DELETE = withAuth<{ id: string }>(
  { permission: "inventory:write", requireTenant: true },
  async (_req, ctx, route) => {
    const { id } = await route.params;
    const ingredient = await loadOwnedIngredient(id, ctx.tenantId);
    if (!ingredient) return jsonError("Ingredient not found.", 404);

    try {
      await db.ingredient.delete({ where: { id } });
      return NextResponse.json({ ok: true });
    } catch (err) {
      console.error("[tenant/inventory/ingredients DELETE] failed", err);
      return jsonError("Failed to delete ingredient.", 500);
    }
  }
);
