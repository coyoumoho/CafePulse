import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { round2 } from "@/lib/dto";
import type { RecipeDTO, RecipeLineDTO } from "@/lib/types";

type RecipeItemWithIngredient = {
  ingredientId: string;
  qty: number;
  ingredient: {
    name: string;
    nameAr: string | null;
    nameFr: string | null;
    unit: string;
    unitCost: number;
  };
};

/** Builds a RecipeDTO (cost per serving = recipe lines, else direct unitCost). */
function toRecipeDTO(
  item: {
    id: string;
    name: string;
    nameAr: string | null;
    nameFr: string | null;
    categoryId: string | null;
    price: number;
    imageUrl: string | null;
    unitCost: number | null;
    category: { name: string } | null;
  },
  lines: RecipeItemWithIngredient[]
): RecipeDTO {
  const lineDTOs: RecipeLineDTO[] = lines.map((l) => ({
    ingredientId: l.ingredientId,
    name: l.ingredient.name,
    nameAr: l.ingredient.nameAr,
    nameFr: l.ingredient.nameFr,
    unit: l.ingredient.unit,
    qty: l.qty,
    unitCost: l.ingredient.unitCost,
    lineCost: round2(l.qty * l.ingredient.unitCost),
  }));
  const costPerServing = lineDTOs.length
    ? round2(lineDTOs.reduce((sum, l) => sum + l.lineCost, 0))
    : (item.unitCost ?? 0);
  return {
    menuItemId: item.id,
    name: item.name,
    nameAr: item.nameAr,
    nameFr: item.nameFr,
    categoryId: item.categoryId,
    categoryName: item.category?.name ?? null,
    price: item.price,
    imageUrl: item.imageUrl,
    unitCost: item.unitCost,
    costPerServing,
    lines: lineDTOs,
  };
}

// PUT /api/tenant/inventory/recipes/[itemId] — replace the recipe of a menu
// item: { lines: [{ ingredientId, qty }], unitCost?: number | null }.
// An empty lines array clears the recipe. OWNER/MANAGER only.
export const PUT = withAuth<{ itemId: string }>(
  { permission: "inventory:write", requireTenant: true },
  async (req, ctx, route) => {
    const { itemId } = await route.params;

    // Tenant isolation: the menu item must belong to this workspace.
    const item = await db.menuItem.findUnique({ where: { id: itemId }, include: { category: true } });
    if (!item || item.tenantId !== ctx.tenantId) {
      return jsonError("Menu item not found.", 404);
    }

    try {
      const body = (await req.json().catch(() => null)) as {
        lines?: { ingredientId?: string; qty?: number }[] | null;
        unitCost?: number | null;
      } | null;

      if (!body || !Array.isArray(body.lines)) {
        return jsonError("Recipe lines are required.", 400);
      }
      if (body.lines.length > 30) {
        return jsonError("A recipe can have at most 30 lines.", 400);
      }

      const seen = new Set<string>();
      const lines: { ingredientId: string; qty: number }[] = [];
      for (const raw of body.lines) {
        const ingredientId = String(raw?.ingredientId ?? "").trim();
        if (!ingredientId) return jsonError("Unknown ingredient.", 400);
        if (seen.has(ingredientId)) {
          return jsonError("Each ingredient can appear only once in a recipe.", 400);
        }
        const qty = Number(raw?.qty);
        if (!Number.isFinite(qty) || qty < 0.01 || qty > 100_000) {
          return jsonError("Recipe quantities must be between 0.01 and 100000.", 400);
        }
        seen.add(ingredientId);
        lines.push({ ingredientId, qty });
      }

      // Every referenced ingredient must belong to this tenant.
      const ingredients = await db.ingredient.findMany({
        where: { id: { in: [...seen] }, tenantId: ctx.tenantId },
        select: { id: true },
      });
      if (ingredients.length !== seen.size) {
        return jsonError("Unknown ingredient.", 400);
      }

      // unitCost: null clears the override, a number replaces it; when the
      // key is absent the existing value is left untouched.
      let unitCost: number | null | undefined;
      if (body.unitCost !== undefined) {
        if (body.unitCost === null) {
          unitCost = null;
        } else {
          const value = Number(body.unitCost);
          if (!Number.isFinite(value) || value < 0 || value > 1_000_000) {
            return jsonError("Unit cost must be between 0 and 1000000.", 400);
          }
          unitCost = round2(value);
        }
      }

      await db.$transaction(async (tx) => {
        await tx.recipeItem.deleteMany({ where: { menuItemId: item.id } });
        for (const line of lines) {
          await tx.recipeItem.create({
            data: { menuItemId: item.id, ingredientId: line.ingredientId, qty: line.qty },
          });
        }
        if (unitCost !== undefined) {
          await tx.menuItem.update({ where: { id: item.id }, data: { unitCost } });
        }
      });

      const [freshItem, freshLines] = await Promise.all([
        db.menuItem.findUnique({ where: { id: item.id }, include: { category: true } }),
        db.recipeItem.findMany({ where: { menuItemId: item.id }, include: { ingredient: true } }),
      ]);
      if (!freshItem) return jsonError("Menu item not found.", 404);

      return NextResponse.json({ recipe: toRecipeDTO(freshItem, freshLines) });
    } catch (err) {
      console.error("[tenant/inventory/recipes PUT] failed", err);
      return jsonError("Failed to save recipe.", 500);
    }
  }
);
