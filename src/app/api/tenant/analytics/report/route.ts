import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { buildFinancialReport, resolveRange } from "@/lib/analytics";

// GET /api/tenant/analytics/report?from=YYYY-MM-DD&to=YYYY-MM-DD
// Full financial report (FinancialReport). OWNER/MANAGER only (analytics:read).
export const GET = withAuth(
  { permission: "analytics:read", requireTenant: true },
  async (req, ctx) => {
    try {
      const range = resolveRange(new URL(req.url).searchParams);
      if (!range) return jsonError("Invalid date range.", 400);

      const tenant = await db.tenant.findUnique({ where: { id: ctx.tenantId } });
      if (!tenant) return jsonError("Café not found.", 404);

      const report = await buildFinancialReport(ctx.tenantId, tenant, range);
      return NextResponse.json(report);
    } catch (err) {
      console.error("[tenant/analytics/report] failed", err);
      return jsonError("Failed to build financial report.", 500);
    }
  }
);
