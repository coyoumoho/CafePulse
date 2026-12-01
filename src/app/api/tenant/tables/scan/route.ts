import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { summarizeTableBills } from "@/lib/table-session";
import { originOf, parseScannedTableRef, toTableDTO } from "@/lib/tables";
import type { TableDTO } from "@/lib/types";

// POST /api/tenant/tables/scan — Phase 7 waiter QR scanning.
//
// A signed-in waiter/manager scans a table's QR code (camera scanner or
// pasted string). The RAW scan is parsed into a table reference
// (`?cafe=<slug>&table=<N>` deterministic codes or legacy tokens), resolved
// against THIS workspace and returned as a full TableDTO — including the
// live bill summary, so the waiter lands directly on that table's ACTIVE
// session and can enter the order manually.
//
//   body: { scan: string }      the raw scanned QR payload
//   400 unparseable scan / not a CafePulse table code
//   404 table unknown, deactivated, or belonging to another café
//   200 { table: TableDTO }
export const POST = withAuth({ permission: "tables:read", requireTenant: true }, async (req, ctx) => {
  try {
    const body = (await req.json().catch(() => null)) as { scan?: string } | null;
    const scan = typeof body?.scan === "string" ? body.scan.trim() : "";

    if (!scan) {
      return jsonError("Provide the scanned QR string.", 400);
    }

    const ref = parseScannedTableRef(scan);
    if (!ref) {
      return jsonError("This QR code is not a CafePulse table code.", 400);
    }

    let table: {
      id: string;
      number: number;
      label: string | null;
      seats: number;
      qrToken: string;
      isActive: boolean;
      tenantId: string;
    } | null = null;

    if (ref.cafe) {
      // Deterministic code — the slug must match the caller's own workspace.
      const tenant = await db.tenant.findUnique({ where: { slug: ref.cafe } });
      if (!tenant || tenant.id !== ctx.tenantId) {
        return jsonError("This QR code belongs to another café, not your workspace.", 404);
      }
      table = await db.cafeTable.findFirst({
        where: { tenantId: ctx.tenantId, number: ref.table! },
      });
    } else {
      // Legacy token code — resolved globally, then ownership-checked.
      const found = await db.cafeTable.findUnique({ where: { qrToken: ref.token! } });
      if (found && found.tenantId !== ctx.tenantId) {
        return jsonError("This QR code belongs to another café, not your workspace.", 404);
      }
      table = found;
    }

    if (!table || !table.isActive) {
      return jsonError("Table not found or deactivated in this workspace.", 404);
    }

    const [tenant, summaries] = await Promise.all([
      db.tenant.findUnique({ where: { id: ctx.tenantId }, select: { slug: true } }),
      summarizeTableBills(ctx.tenantId),
    ]);

    const dto: TableDTO = await toTableDTO(
      table,
      originOf(req),
      tenant?.slug ?? "",
      summaries.get(table.id)
    );

    return NextResponse.json({ table: dto });
  } catch (err) {
    console.error("[tenant/tables/scan POST] failed", err);
    return jsonError("Failed to resolve the scanned table.", 500);
  }
});
