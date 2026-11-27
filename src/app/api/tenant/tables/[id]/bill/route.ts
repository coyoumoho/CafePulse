import { NextResponse } from "next/server";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { buildTableBill } from "@/lib/table-session";

// GET /api/tenant/tables/[id]/bill — the table's REAL-TIME itemized bill.
//
// Computed LIVE from the database on every request (never a stored snapshot):
// every unpaid, non-cancelled order of this table sitting, each itemized from
// its order row, plus the shared cart lines not sent to the kitchen yet.
// Totals use the tenant's LIVE tax rate. This is the payload behind the
// "Bill / Invoice" action in the tables view and the printed table ticket.
//
//   404 unknown table (or not owned by this tenant)
//   200 { bill: TableBillDTO }
export const GET = withAuth<{ id: string }>(
  { permission: "orders:read", requireTenant: true },
  async (_req, ctx, route) => {
    try {
      const { id } = await route.params;
      const bill = await buildTableBill(id, ctx.tenantId);
      if (!bill) return jsonError("Table not found.", 404);
      return NextResponse.json({ bill });
    } catch (err) {
      console.error("[tenant/tables/bill GET] failed", err);
      return jsonError("Failed to load the table bill.", 500);
    }
  }
);
