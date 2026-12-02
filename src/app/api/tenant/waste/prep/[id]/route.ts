import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import type { PrepAdjustmentDTO } from "@/lib/types";

/** Maps a PrepAdjustment row to its DTO (nameAr/nameFr come from the live menu). */
function toPrepSuggestionDTO(
  row: {
    id: string;
    menuItemId: string;
    itemName: string;
    currentPrep: number;
    suggestedPrep: number;
    demandAvg: number;
    soldQty: number;
    wasteQty: number;
    overPrepWasteQty: number;
    windowDays: number;
    dailySaving: number;
    confidence: number;
    status: string;
    createdAt: Date;
  },
  nameAr: string | null,
  nameFr: string | null
): PrepAdjustmentDTO {
  return {
    id: row.id,
    menuItemId: row.menuItemId,
    itemName: row.itemName,
    nameAr,
    nameFr,
    currentPrep: row.currentPrep,
    suggestedPrep: row.suggestedPrep,
    delta: row.suggestedPrep - row.currentPrep,
    demandAvg: row.demandAvg,
    soldQty: row.soldQty,
    wasteQty: row.wasteQty,
    overPrepWasteQty: row.overPrepWasteQty,
    windowDays: row.windowDays,
    dailySaving: row.dailySaving,
    confidence: row.confidence,
    status: row.status as PrepAdjustmentDTO["status"],
    createdAt: row.createdAt.toISOString(),
  };
}

// PATCH /api/tenant/waste/prep/[id] — accept or dismiss a prep suggestion.
// Only PENDING rows can change status; the decision is kept in the history.
// OWNER/MANAGER only (waste:manage). Tenant-scoped: another tenant's
// suggestion is a 404.
export const PATCH = withAuth<{ id: string }>(
  { permission: "waste:manage", requireTenant: true },
  async (req, ctx, route) => {
    const { id } = await route.params;
    const existing = await db.prepAdjustment.findFirst({ where: { id, tenantId: ctx.tenantId } });
    if (!existing) {
      return jsonError("Prep suggestion not found.", 404);
    }

    try {
      const body = (await req.json().catch(() => null)) as { status?: string } | null;
      const status = String(body?.status ?? "");
      if (status !== "ACCEPTED" && status !== "DISMISSED") {
        return jsonError("Status must be one of: ACCEPTED, DISMISSED.", 400);
      }
      if (existing.status !== "PENDING") {
        return jsonError("Only pending suggestions can be accepted or dismissed.", 400);
      }

      const updated = await db.prepAdjustment.update({ where: { id }, data: { status } });

      // nameAr/nameFr are not stored on the row — enrich from the live menu.
      const menuItem = await db.menuItem.findFirst({
        where: { id: updated.menuItemId, tenantId: ctx.tenantId },
        select: { nameAr: true, nameFr: true },
      });

      await logAudit({
        actorEmail: ctx.user.email,
        actorName: ctx.user.name,
        action: status === "ACCEPTED" ? "PREP_SUGGESTION_ACCEPTED" : "PREP_SUGGESTION_DISMISSED",
        targetType: "waste-prep",
        targetName: updated.itemName,
        details: JSON.stringify({
          id,
          suggestedPrep: updated.suggestedPrep,
          dailySaving: updated.dailySaving,
        }),
      });

      return NextResponse.json({
        suggestion: toPrepSuggestionDTO(updated, menuItem?.nameAr ?? null, menuItem?.nameFr ?? null),
      });
    } catch (err) {
      console.error("[tenant/waste/prep PATCH] failed", err);
      return jsonError("Failed to update the prep suggestion.", 500);
    }
  }
);
