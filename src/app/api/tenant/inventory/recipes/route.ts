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

type MenuItemWithCategory = {
  id: string;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  categoryId: string | null;
  price: number;
  imageUrl: string | null;
  unitCost: number | null;
  category: { name: string; sortOrder: number } | null;
};

/** Builds a RecipeDTO (cost per serving = recipe lines, else direct unitCost). */
function toRecipeDTO(item: MenuItemWithCategory, lines: RecipeItemWithIngredient[]): RecipeDTO {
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

// GET /api/tenant/inventory/recipes — every tenant menu item (available or
// not) with its recipe lines and cost per serving, ordered by category then
// item name.
export const GET = withAuth({ permission: "inventory:read", requireTenant: true }, async (_req, ctx) => {
  try {
    const [items, recipeItems] = await Promise.all([
      db.menuItem.findMany({ where: { tenantId: ctx.tenantId }, include: { category: true } }),
      db.recipeItem.findMany({
        where: { menuItem: { tenantId: ctx.tenantId } },
        include: { ingredient: true },
      }),
    ]);

    const linesByItem = new Map<string, RecipeItemWithIngredient[]>();
    for (const line of recipeItems) {
      const bucket = linesByItem.get(line.menuItemId);
      if (bucket) bucket.push(line);
      else linesByItem.set(line.menuItemId, [line]);
    }

    // Uncategorized items (sortOrder fallback -1) float to the top, mirroring
    // the menu route ordering.
    items.sort((a, b) => {
      const ca = a.category?.sortOrder ?? -1;
      const cb = b.category?.sortOrder ?? -1;
      if (ca !== cb) return ca - cb;
      return a.name.localeCompare(b.name);
    });

    const recipes: RecipeDTO[] = items.map((item) =>
      toRecipeDTO(item, linesByItem.get(item.id) ?? [])
    );
    return NextResponse.json({ recipes });
  } catch (err) {
    console.error("[tenant/inventory/recipes GET] failed", err);
    return jsonError("Failed to load recipes.", 500);
  }
});
