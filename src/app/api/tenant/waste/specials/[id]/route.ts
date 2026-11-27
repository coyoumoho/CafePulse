import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import { publishSpecial } from "@/lib/waste";

// PATCH /api/tenant/waste/specials/[id] — publish a surplus special to the
// real menu (the engine copies the base recipe so live orders keep deducting
// the surplus ingredient) or dismiss it. Only PENDING rows can be handled.
// OWNER/MANAGER only (waste:manage). Tenant-scoped: another tenant's
// suggestion is a 404.
export const PATCH = withAuth<{ id: string }>(
  { permission: "waste:manage", requireTenant: true },
  async (req, ctx, route) => {
    const { id } = await route.params;

    try {
      const body = (await req.json().catch(() => null)) as { action?: string } | null;
      const action = String(body?.action ?? "");
      if (action !== "PUBLISH" && action !== "DISMISS") {
        return jsonError("Action must be one of: PUBLISH, DISMISS.", 400);
      }

      // Tenant-scoped load: a suggestion from another tenant is a 404.
      const suggestion = await db.specialSuggestion.findFirst({
        where: { id, tenantId: ctx.tenantId },
      });
      if (!suggestion) {
        return jsonError("Special suggestion not found.", 404);
      }

      if (action === "PUBLISH") {
        const result = await publishSpecial(ctx.tenantId, id);
        if ("error" in result) return jsonError(result.error, 400);

        await logAudit({
          actorEmail: ctx.user.email,
          actorName: ctx.user.name,
          action: "SPECIAL_PUBLISHED",
          targetType: "waste-specials",
          targetName: suggestion.name,
          details: JSON.stringify({ menuItemId: result.menuItemId, price: suggestion.suggestedPrice }),
        });

        return NextResponse.json({ menuItemId: result.menuItemId });
      }

      // DISMISS — only PENDING rows can be dismissed.
      if (suggestion.status !== "PENDING") {
        return jsonError("Only pending suggestions can be dismissed.", 400);
      }

      await db.specialSuggestion.update({ where: { id }, data: { status: "DISMISSED" } });
      await logAudit({
        actorEmail: ctx.user.email,
        actorName: ctx.user.name,
        action: "SPECIAL_DISMISSED",
        targetType: "waste-specials",
        targetName: suggestion.name,
        details: JSON.stringify({ id }),
      });

      return NextResponse.json({ ok: true });
    } catch (err) {
      console.error("[tenant/waste/specials PATCH] failed", err);
      return jsonError("Failed to update the special suggestion.", 500);
    }
  }
);
