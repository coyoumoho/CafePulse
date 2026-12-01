import { NextResponse } from "next/server";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import { notifyRoles } from "@/lib/notifications";
import { generateSpecialSuggestions, listSpecialSuggestions } from "@/lib/waste";

// GET /api/tenant/waste/specials — the current PENDING surplus-rescue special
// suggestions plus the decided history (newest first). Readable by all tenant
// roles (waste:read); strictly scoped to the caller's tenant.
export const GET = withAuth({ permission: "waste:read", requireTenant: true }, async (_req, ctx) => {
  try {
    return NextResponse.json(await listSpecialSuggestions(ctx.tenantId));
  } catch (err) {
    console.error("[tenant/waste/specials GET] failed", err);
    return jsonError("Failed to load special suggestions.", 500);
  }
});

// POST /api/tenant/waste/specials — run the surplus-repurposing engine:
// detects ingredients whose stock outlives consumption, picks the recipe that
// burns the surplus fastest and proposes a limited-time rescue special (LLM
// naming with deterministic fallback — the call can take a few seconds).
// Replaces all PENDING rows; decided history is preserved.
// OWNER/MANAGER only (waste:manage).
export const POST = withAuth({ permission: "waste:manage", requireTenant: true }, async (_req, ctx) => {
  try {
    const suggestions = await generateSpecialSuggestions(ctx.tenantId);

    // Phase 6 — the engine minted new surplus-rescue specials: alert
    // Managers + Owners (the actor who ran the engine is excluded).
    if (suggestions.length > 0) {
      const top = suggestions[0];
      await notifyRoles(ctx.tenantId, ["MANAGER", "OWNER"], {
        type: "SURPLUS_SPECIAL",
        title: "New surplus special suggested",
        message: `The engine suggests ${suggestions.length} surplus special(s). Top: “${top.name}” at ${top.suggestedPrice}.`,
        link: "dashboard/waste",
        entityId: top.id,
        excludeUserId: ctx.user.id,
        payload: {
          count: suggestions.length,
          item: top.name,
          itemAr: top.nameAr || top.name,
          itemFr: top.nameFr || top.name,
          price: top.suggestedPrice,
        },
      });
    }

    await logAudit({
      actorEmail: ctx.user.email,
      actorName: ctx.user.name,
      action: "SPECIALS_GENERATED",
      targetType: "waste-specials",
      targetName: "-",
      details: JSON.stringify({ generated: suggestions.length }),
    });

    return NextResponse.json({ generated: suggestions.length, suggestions }, { status: 201 });
  } catch (err) {
    console.error("[tenant/waste/specials POST] failed", err);
    return jsonError("Failed to generate surplus specials.", 500);
  }
});
