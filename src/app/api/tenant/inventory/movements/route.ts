import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import type { StockMovementDTO } from "@/lib/types";

// GET /api/tenant/inventory/movements?limit=50 — stock movement ledger,
// newest first (limit 1–200, default 50). Readable by all tenant roles.
export const GET = withAuth({ permission: "inventory:read", requireTenant: true }, async (req, ctx) => {
  try {
    const { searchParams } = new URL(req.url);
    let limit = 50;
    const limitRaw = searchParams.get("limit");
    if (limitRaw !== null && limitRaw !== "") {
      const parsed = Number(limitRaw);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 200) {
        return jsonError("Limit must be an integer between 1 and 200.", 400);
      }
      limit = parsed;
    }

    const movements = await db.stockMovement.findMany({
      where: { tenantId: ctx.tenantId },
      orderBy: { createdAt: "desc" },
      take: limit,
      include: { ingredient: true },
    });

    const data: StockMovementDTO[] = movements.map((m) => ({
      id: m.id,
      ingredientId: m.ingredientId,
      ingredientName: m.ingredient.name,
      delta: m.delta,
      reason: m.reason,
      note: m.note,
      actorName: m.actorName,
      createdAt: m.createdAt.toISOString(),
    }));

    return NextResponse.json({ movements: data });
  } catch (err) {
    console.error("[tenant/inventory/movements GET] failed", err);
    return jsonError("Failed to load stock movements.", 500);
  }
});
