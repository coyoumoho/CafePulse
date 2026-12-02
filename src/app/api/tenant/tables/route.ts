import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { summarizeTableBills } from "@/lib/table-session";
import { newQrToken, originOf, toTableDTO } from "@/lib/tables";

// GET /api/tenant/tables — table list with on-demand QR data-URLs for the
// current origin (the QR image itself is never persisted) plus each table's
// LIVE bill summary (unpaid orders + shared-cart quantity). Every QR encodes
// the deterministic `/?cafe=<slug>&table=<number>` URL.
export const GET = withAuth({ permission: "tables:read", requireTenant: true }, async (req, ctx) => {
  try {
    const [tables, tenant] = await Promise.all([
      db.cafeTable.findMany({
        where: { tenantId: ctx.tenantId },
        orderBy: { number: "asc" },
      }),
      db.tenant.findUnique({
        where: { id: ctx.tenantId },
        select: { slug: true },
      }),
    ]);

    const origin = originOf(req);
    const slug = tenant?.slug ?? "";
    const summaries = await summarizeTableBills(ctx.tenantId);
    const data = await Promise.all(
      tables.map((t) => toTableDTO(t, origin, slug, summaries.get(t.id)))
    );
    return NextResponse.json({ tables: data });
  } catch (err) {
    console.error("[tenant/tables GET] failed", err);
    return jsonError("Failed to load tables.", 500);
  }
});

// POST /api/tenant/tables — create a table (409 when the number is taken).
export const POST = withAuth({ permission: "tables:write", requireTenant: true }, async (req, ctx) => {
  try {
    const body = (await req.json().catch(() => null)) as {
      number?: number;
      label?: string;
      seats?: number;
    } | null;

    const number = Number(body?.number);
    if (!Number.isInteger(number) || number < 1 || number > 9999) {
      return jsonError("Table number must be an integer between 1 and 9999.", 400);
    }

    let label: string | null = null;
    if (typeof body?.label === "string") {
      const trimmed = body.label.trim();
      if (trimmed.length > 30) return jsonError("Table label must be at most 30 characters.", 400);
      label = trimmed || null;
    }

    let seats = 2;
    if (body?.seats !== undefined) {
      seats = Number(body.seats);
      if (!Number.isInteger(seats) || seats < 1 || seats > 50) {
        return jsonError("Seats must be an integer between 1 and 50.", 400);
      }
    }

    const existing = await db.cafeTable.findFirst({
      where: { tenantId: ctx.tenantId, number },
      select: { id: true },
    });
    if (existing) {
      return jsonError(`Table ${number} already exists.`, 409);
    }

    const created = await db.cafeTable.create({
      data: {
        tenantId: ctx.tenantId,
        number,
        label,
        seats,
        qrToken: newQrToken(),
      },
    });

    // The QR must encode the tenant slug — fetch it for the deterministic URL.
    const tenant = await db.tenant.findUnique({
      where: { id: ctx.tenantId },
      select: { slug: true },
    });

    const table = await toTableDTO(created, originOf(req), tenant?.slug ?? "");
    return NextResponse.json({ table }, { status: 201 });
  } catch (err) {
    console.error("[tenant/tables POST] failed", err);
    return jsonError("Failed to create table.", 500);
  }
});
