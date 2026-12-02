import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";

// DELETE /api/tenant/waste/[id] — permanently remove a waste log (historical
// correction). Ingredient stock is NOT restored: the WASTE stock movements
// stay in the ledger as the original deduction record.
// OWNER/MANAGER only (waste:manage). Tenant-scoped: another tenant's log is a 404.
export const DELETE = withAuth<{ id: string }>(
  { permission: "waste:manage", requireTenant: true },
  async (_req, ctx, route) => {
    const { id } = await route.params;
    const existing = await db.wasteLog.findFirst({ where: { id, tenantId: ctx.tenantId } });
    if (!existing) {
      return jsonError("Waste log not found.", 404);
    }

    try {
      await db.wasteLog.delete({ where: { id } });
      await logAudit({
        actorEmail: ctx.user.email,
        actorName: ctx.user.name,
        action: "WASTE_LOG_DELETED",
        targetType: "waste",
        targetName: existing.itemName,
        details: JSON.stringify({ id, cost: existing.estimatedCost }),
      });
      return NextResponse.json({ ok: true });
    } catch (err) {
      console.error("[tenant/waste DELETE] failed", err);
      return jsonError("Failed to delete the waste log.", 500);
    }
  }
);
