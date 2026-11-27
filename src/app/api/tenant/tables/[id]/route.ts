import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { newQrToken, originOf, toTableDTO } from "@/lib/tables";

/** Statuses that mean a table is currently serving an in-flight order. */
const ACTIVE_ORDER_STATUSES = ["PENDING", "PREPARING", "READY"];

async function findOwnedTable(id: string, tenantId: string) {
  const table = await db.cafeTable.findUnique({ where: { id } });
  if (!table || table.tenantId !== tenantId) return null;
  return table;
}

// PATCH /api/tenant/tables/[id] — edit label/seats/active state, optionally
// regenerate the QR token (invalidates previously printed QR codes).
export const PATCH = withAuth<{ id: string }>(
  { permission: "tables:write", requireTenant: true },
  async (req, ctx, route) => {
    const { id } = await route.params;
    const table = await findOwnedTable(id, ctx.tenantId);
    if (!table) return jsonError("Table not found.", 404);

    try {
      const body = (await req.json().catch(() => null)) as {
        label?: string;
        seats?: number;
        isActive?: boolean;
        regenerateToken?: boolean;
      } | null;

      const data: Record<string, unknown> = {};

      if (body?.label !== undefined) {
        if (typeof body.label !== "string") return jsonError("Invalid label.", 400);
        const label = body.label.trim() || null;
        if (label && label.length > 30) {
          return jsonError("Table label must be at most 30 characters.", 400);
        }
        data.label = label;
      }
      if (body?.seats !== undefined) {
        const seats = Number(body.seats);
        if (!Number.isInteger(seats) || seats < 1 || seats > 50) {
          return jsonError("Seats must be an integer between 1 and 50.", 400);
        }
        data.seats = seats;
      }
      if (typeof body?.isActive === "boolean") data.isActive = body.isActive;
      if (body?.regenerateToken === true) data.qrToken = newQrToken();

      if (Object.keys(data).length === 0) {
        return jsonError("Nothing to update.", 400);
      }

      const updated = await db.cafeTable.update({ where: { id }, data });
      // The QR encodes the tenant slug — fetch it for the deterministic URL.
      const tenant = await db.tenant.findUnique({
        where: { id: ctx.tenantId },
        select: { slug: true },
      });
      const dto = await toTableDTO(updated, originOf(req), tenant?.slug ?? "");
      return NextResponse.json({ table: dto });
    } catch (err) {
      console.error("[tenant/tables PATCH] failed", err);
      return jsonError("Failed to update table.", 500);
    }
  }
);

// DELETE /api/tenant/tables/[id] — 409 while in-flight orders reference it.
// Historical (completed/cancelled) orders keep their data; their table link
// is nulled by the schema's SetNull rule.
export const DELETE = withAuth<{ id: string }>(
  { permission: "tables:write", requireTenant: true },
  async (_req, ctx, route) => {
    const { id } = await route.params;
    const table = await findOwnedTable(id, ctx.tenantId);
    if (!table) return jsonError("Table not found.", 404);

    try {
      const activeOrders = await db.order.count({
        where: { tableId: id, status: { in: ACTIVE_ORDER_STATUSES } },
      });
      if (activeOrders > 0) {
        return jsonError(
          `Table ${table.number} has ${activeOrders} active order${activeOrders === 1 ? "" : "s"}. Complete or settle them first.`,
          409
        );
      }

      await db.cafeTable.delete({ where: { id } });
      return NextResponse.json({ ok: true });
    } catch (err) {
      console.error("[tenant/tables DELETE] failed", err);
      return jsonError("Failed to delete table.", 500);
    }
  }
);
