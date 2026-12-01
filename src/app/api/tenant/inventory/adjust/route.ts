import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { checkIngredientStockAlerts } from "@/lib/notifications";
import { round2 } from "@/lib/dto";
import type { IngredientDTO } from "@/lib/types";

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

// POST /api/tenant/inventory/adjust — { ingredientId, newQty, note? }
// Sets stock to an absolute value (negative allowed) and logs the delta as
// an ADJUSTMENT movement, atomically.
export const POST = withAuth(
  { permission: "inventory:write", requireTenant: true },
  async (req, ctx) => {
    try {
      const body = (await req.json().catch(() => null)) as {
        ingredientId?: string;
        newQty?: number;
        note?: string;
      } | null;

      const ingredientId = String(body?.ingredientId ?? "").trim();
      if (!ingredientId) return jsonError("Ingredient not found.", 404);

      const newQty = Number(body?.newQty);
      if (!Number.isFinite(newQty) || newQty < -1_000_000 || newQty > 1_000_000) {
        return jsonError("New quantity must be between -1000000 and 1000000.", 400);
      }

      let note: string | null = null;
      if (typeof body?.note === "string") {
        const trimmed = body.note.trim();
        if (trimmed.length > 200) return jsonError("Note must be at most 200 characters.", 400);
        note = trimmed || null;
      }

      // Tenant isolation: unknown ids and other tenants' ingredients are
      // indistinguishable (404 either way).
      const ingredient = await db.ingredient.findUnique({ where: { id: ingredientId } });
      if (!ingredient || ingredient.tenantId !== ctx.tenantId) {
        return jsonError("Ingredient not found.", 404);
      }

      const previousQty = ingredient.stockQty;

      const updated = await db.$transaction(async (tx) => {
        const fresh = await tx.ingredient.update({
          where: { id: ingredientId },
          data: { stockQty: newQty },
        });
        await tx.stockMovement.create({
          data: {
            tenantId: ctx.tenantId,
            ingredientId,
            delta: round2(newQty - previousQty),
            reason: "ADJUSTMENT",
            note,
            actorName: ctx.user.name,
          },
        });
        return fresh;
      });

      const usedInCount = await db.recipeItem.count({ where: { ingredientId } });

      // Phase 6 — threshold alerts after the manual adjustment crossed the
      // minimum-stock line or zero (deduped per ingredient; actor excluded).
      await checkIngredientStockAlerts(ctx.tenantId, [ingredientId], {
        excludeUserId: ctx.user.id,
      });

      return NextResponse.json({ ingredient: toIngredientDTO(updated, usedInCount) });
    } catch (err) {
      console.error("[tenant/inventory/adjust POST] failed", err);
      return jsonError("Failed to adjust ingredient stock.", 500);
    }
  }
);
