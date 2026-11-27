import { NextResponse } from "next/server";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import { listPrepAdjustments, runPrepAnalysis } from "@/lib/waste";

// GET /api/tenant/waste/prep — the current PENDING prep-adjustment suggestions
// plus the decided history (newest first). Readable by all tenant roles
// (waste:read); strictly scoped to the caller's tenant.
export const GET = withAuth({ permission: "waste:read", requireTenant: true }, async (_req, ctx) => {
  try {
    return NextResponse.json(await listPrepAdjustments(ctx.tenantId));
  } catch (err) {
    console.error("[tenant/waste/prep GET] failed", err);
    return jsonError("Failed to load prep suggestions.", 500);
  }
});

// POST /api/tenant/waste/prep — run the prep-adjustment engine: over-prep
// waste vs sold demand over the last 14 days recommends a tuned daily prep
// level per item. Replaces all PENDING rows; decided history is preserved.
// OWNER/MANAGER only (waste:manage).
export const POST = withAuth({ permission: "waste:manage", requireTenant: true }, async (_req, ctx) => {
  try {
    const suggestions = await runPrepAnalysis(ctx.tenantId);

    await logAudit({
      actorEmail: ctx.user.email,
      actorName: ctx.user.name,
      action: "PREP_ANALYSIS_RUN",
      targetType: "waste-prep",
      targetName: "-",
      details: JSON.stringify({ generated: suggestions.length }),
    });

    return NextResponse.json({ generated: suggestions.length, suggestions }, { status: 201 });
  } catch (err) {
    console.error("[tenant/waste/prep POST] failed", err);
    return jsonError("Failed to run the prep analysis.", 500);
  }
});
