import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import { checkIngredientStockAlerts, notifyRoles } from "@/lib/notifications";
import {
  MAX_ANALYTICS_DAYS,
  getWasteAnalytics,
  isWasteReason,
  isWasteShift,
  isWasteSource,
  logWasteEvent,
} from "@/lib/waste";
import type { WasteShift } from "@/lib/types";

interface WasteLogBody {
  kind?: string;
  menuItemId?: string;
  ingredientId?: string;
  weightGrams?: number;
  servings?: number;
  source?: string;
  reason?: string;
  shift?: string;
  note?: string;
}

// GET /api/tenant/waste?days=7 — aggregated waste analytics for the last
// `days` days (whole number, out-of-range integers are clamped to 1-90;
// non-numeric values are rejected). Strictly scoped to the caller's tenant.
export const GET = withAuth({ permission: "waste:read", requireTenant: true }, async (req, ctx) => {
  try {
    const { searchParams } = new URL(req.url);
    let days = 7;
    const daysRaw = searchParams.get("days");
    if (daysRaw !== null && daysRaw !== "") {
      const parsed = Number(daysRaw);
      if (!Number.isInteger(parsed)) {
        return jsonError("Days must be an integer between 1 and 90.", 400);
      }
      days = Math.max(1, Math.min(parsed, MAX_ANALYTICS_DAYS));
    }

    const analytics = await getWasteAnalytics(ctx.tenantId, days);
    return NextResponse.json({ analytics });
  } catch (err) {
    console.error("[tenant/waste GET] failed", err);
    return jsonError("Failed to load waste analytics.", 500);
  }
});

// POST /api/tenant/waste — log a discard event from a kitchen scale (weight in
// grams), the POS or a manual entry. The engine expands the amount against the
// recipe standard, deducts ingredient stock and writes WASTE stock movements.
// Open to all tenant roles (waste:log); the response carries the persisted
// log, the recipe-standard analysis and the stock impact for instant feedback.
export const POST = withAuth({ permission: "waste:log", requireTenant: true }, async (req, ctx) => {
  try {
    const body = (await req.json().catch(() => null)) as WasteLogBody | null;

    const kind = String(body?.kind ?? "");
    if (kind !== "MENU_ITEM" && kind !== "INGREDIENT") {
      return jsonError("Kind must be one of: MENU_ITEM, INGREDIENT.", 400);
    }

    const menuItemId = String(body?.menuItemId ?? "").trim();
    if (kind === "MENU_ITEM" && !menuItemId) {
      return jsonError("menuItemId is required for menu-item waste.", 400);
    }

    const ingredientId = String(body?.ingredientId ?? "").trim();
    if (kind === "INGREDIENT" && !ingredientId) {
      return jsonError("ingredientId is required for ingredient waste.", 400);
    }

    let weightGrams: number | undefined;
    if (body?.weightGrams !== undefined && body?.weightGrams !== null) {
      const parsed = Number(body.weightGrams);
      if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 100_000) {
        return jsonError("Weight must be greater than 0 and at most 100000 grams.", 400);
      }
      weightGrams = parsed;
    }

    let servings: number | undefined;
    if (body?.servings !== undefined && body?.servings !== null) {
      const parsed = Number(body.servings);
      if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 500) {
        return jsonError("Servings must be greater than 0 and at most 500.", 400);
      }
      servings = parsed;
    }

    const source = String(body?.source ?? "");
    if (!isWasteSource(source)) {
      return jsonError("Source must be one of: SCALE, POS, MANUAL.", 400);
    }

    const reason = String(body?.reason ?? "");
    if (!isWasteReason(reason)) {
      return jsonError(
        "Reason must be one of: OVER_PREP, EXPIRED, SPILLED, QUALITY, CUSTOMER_RETURN, PREP_ERROR, OTHER.",
        400
      );
    }

    // Optional: when omitted the engine derives the shift from the UTC hour.
    let shift: WasteShift | undefined;
    if (body?.shift !== undefined && body?.shift !== null && String(body.shift) !== "") {
      const parsed = String(body.shift);
      if (!isWasteShift(parsed)) {
        return jsonError("Shift must be one of: MORNING, AFTERNOON, EVENING.", 400);
      }
      shift = parsed;
    }

    let note: string | null = null;
    if (typeof body?.note === "string") {
      const trimmed = body.note.trim();
      if (trimmed.length > 280) return jsonError("Note must be at most 280 characters.", 400);
      note = trimmed || null;
    }

    const result = await logWasteEvent(ctx.tenantId, ctx.user.name, {
      kind,
      menuItemId: menuItemId || undefined,
      ingredientId: ingredientId || undefined,
      weightGrams,
      servings,
      source,
      reason,
      shift,
      note,
    });
    if ("error" in result) return jsonError(result.error, 400);

    // Phase 6 — high-waste alert: the event cost exceeded the tenant's
    // configured financial threshold (Managers + Owners; the logger excluded).
    const tenantCfg = await db.tenant.findUnique({
      where: { id: ctx.tenantId },
      select: { wasteAlertCost: true, currency: true },
    });
    if (tenantCfg && result.log.estimatedCost >= tenantCfg.wasteAlertCost) {
      const itemBase = result.log.itemName || result.log.ingredientName || "—";
      await notifyRoles(ctx.tenantId, ["MANAGER", "OWNER"], {
        type: "WASTE_HIGH",
        title: "High waste logged",
        message: `A waste event of ${result.log.estimatedCost} ${tenantCfg.currency} was logged: ${itemBase}.`,
        link: "dashboard/waste",
        entityId: result.log.id,
        excludeUserId: ctx.user.id,
        payload: {
          cost: result.log.estimatedCost,
          currency: tenantCfg.currency,
          item: itemBase,
          reason: result.log.reason,
        },
      });
    }

    // Phase 6 — ingredient threshold alerts after the waste deduction.
    await checkIngredientStockAlerts(
      ctx.tenantId,
      result.stockImpact.map((impact) => impact.ingredientId),
      { excludeUserId: ctx.user.id }
    );

    await logAudit({
      actorEmail: ctx.user.email,
      actorName: ctx.user.name,
      action: "WASTE_LOGGED",
      targetType: "waste",
      targetName: result.log.itemName,
      details: JSON.stringify({
        kind: result.log.kind,
        source: result.log.source,
        reason: result.log.reason,
        servings: result.log.servings,
        cost: result.log.estimatedCost,
      }),
    });

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    console.error("[tenant/waste POST] failed", err);
    return jsonError("Failed to log the waste event.", 500);
  }
});
