import { NextResponse } from "next/server";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { buildWasteContext } from "@/lib/waste";

// GET /api/tenant/waste/context — everything the logging form needs: the
// tenant's menu items (with recipe-standard serving weights for scale intake)
// and its raw ingredients. Readable by all tenant roles (waste:read).
export const GET = withAuth({ permission: "waste:read", requireTenant: true }, async (_req, ctx) => {
  try {
    return NextResponse.json(await buildWasteContext(ctx.tenantId));
  } catch (err) {
    console.error("[tenant/waste/context GET] failed", err);
    return jsonError("Failed to load the waste logging context.", 500);
  }
});
