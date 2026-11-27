import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { toInvoiceDTO } from "@/lib/dto";
import type { InvoiceDTO } from "@/lib/types";

// GET /api/tenant/invoices — InvoiceDTO[] newest first (limit 100), joined
// with the order for its number and table.
export const GET = withAuth({ permission: "invoices:read", requireTenant: true }, async (_req, ctx) => {
  try {
    const invoices = await db.invoice.findMany({
      where: { tenantId: ctx.tenantId },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { order: { include: { table: true } } },
    });

    const data: InvoiceDTO[] = invoices.map(toInvoiceDTO);
    return NextResponse.json({ invoices: data });
  } catch (err) {
    console.error("[tenant/invoices GET] failed", err);
    return jsonError("Failed to load invoices.", 500);
  }
});
